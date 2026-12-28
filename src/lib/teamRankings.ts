import type { GameLog, Matchup, TeamBase } from "./types";
import {
  ageGapYears,
  buildOpponentAdjustedRatings,
  byRating,
  bySchedule,
  type OpponentAdjustedRatings,
  type RatingGame,
} from "./powerRating";
import { clamp, isFinal } from "./util";
import { byGameTime, byGameTimeNewest, todayIsoDay } from "./date";
import { weightsForGames } from "./ratingRecency";
import {
  outsideGamesOf,
  scheduleCommunities,
  startingLevel,
  startingLevels,
  type ScheduleCommunities,
} from "./scheduleCommunities";

/**
 * What has been split out so far, re-exported so nothing that imports from here had to change.
 *
 * This file was three thousand lines and a hundred and four exports covering rating maths, name
 * handling, season arithmetic, GameChanger linking and ranking assembly. The split is by seam
 * rather than by size: `types` so the pieces can share shapes without importing each other, and
 * `names` because name handling is the one part with no dependency on any of the rest — a club's
 * name is text, and everything done to it is done before a game or a rating exists.
 */
export * from "./teamRankings/types";
export * from "./teamRankings/names";
export * from "./teamRankings/rosterNames";
export * from "./teamRankings/seasons";
export * from "./teamRankings/games";
export * from "./teamRankings/gameRows";
export * from "./teamRankings/opponentWeb";

import {
  gcRowId,
  isScoutGamePlayed,
  type AgeGroup,
  type FoldedRow,
  type GcTeamLink,
  type MatchupPreview,
  type MatchupTier,
  type NamedAs,
  type ScoutGame,
  type ScoutRankingRow,
  type ScoutTeam,
} from "./teamRankings/types";
import { joinNamedAs, sameNamedAs } from "./teamRankings/namedAs";
import { opponentWeb, type OpponentWeb } from "./teamRankings/opponentWeb";
import { clubsInFitOrder, gamesInFitOrder } from "./teamRankings/fitOrder";
import {
  countsTowardRating,
  LEAGUE_GAME_PREFIX,
  ratedMargin,
  scoreSeenBy,
} from "./teamRankings/games";
import {
  minutesApart,
  ONE_GAME_WINDOW_MINUTES,
  pairKeyOf,
  sameStart,
  scoreOf,
  startMinuteOf,
  startsWithinTheHour,
} from "./teamRankings/gameRows";
import {
  ageGroupChain,
  ageGroupLevel,
  ageGroupYear,
  dateInSquadYear,
  inSegment,
  isRankedAgeLevel,
  rankingPoolGroupIds,
  type SeasonSegment,
} from "./teamRankings/seasons";
import { cleanTeamName, offClubIdFor, teamNameKey } from "./teamRankings/names";
import { filterRankingsByState, resolveOrCreateTeam } from "./teamRankings/rosterNames";
import { mintedIds, NO_RETIRED, type MintedIds, type RetiredIds } from "./teamRankings/retiredIds";

/**
 * Team Rankings is a separate, age-group-scoped-but-globally-rostered ranking pool: teams are a
 * single global list (the same real-world opponent is one entity across seasons/age levels), but a
 * ranking is only ever computed for one age group's games at a time (different age levels aren't
 * comparable). An age group is a user-defined label bundling together whichever League Standings
 * seasons belong to the same age level — e.g. "2027" might bundle a "Fall 2026" and a "Spring
 * 2027" season, since a club often runs two (or more) League Standings seasons per age-group year.
 */

/**
 * The most run-differential any single game can contribute. A 20-0 counts as a 12-0: without a cap
 * one blowout against a weak team would outweigh a season of close wins against strong ones.
 *
 * It was 8. The model check's margin error already read 12 better (`pairedImprovement`), and on win
 * chances 8 looked best only because the curve it was judged with had been tuned for 8. On the pool
 * of 26 September, fitted as the board would have been on 13, 19 and 20 September and scored on the
 * 22,700, 17,100 and 8,200 decided games between ranked clubs after each, 12 with the curve
 * re-fitted to it (`matchupOddsSpread`) lowered the log loss at every cut (0.6042 to 0.6012, 0.5980
 * to 0.5949, 0.5864 to 0.5842) and called the same share of winners (67.1, 67.5 and 68.8%, each
 * within 0.1 of a point). Of that year's 149,500 rated games 31.7% were decided by more than 8 and
 * 12.9% by more than 12, so 12 still stops a rout counting in full: moving to it kept 20 of the 9U
 * top 25, and 201 of the 250 places in the ten pages' top 25s, where no cap at all kept 13 and 147.
 *
 * Exported because the app explains its own ranking to the reader, and a number quoted in prose
 * that has drifted from the number in the maths is worse than not quoting it.
 */
export const RATING_CAP = 12;

/**
 * How many standard errors a rating is discounted by before it is ranked or shown.
 *
 * The fit's rating is a best guess, and a best guess from four games is not the same claim as the
 * same number from forty. The ridge already pulls a thin record toward the mean — that is what
 * makes the guess as good as it can be — but it does not make the table honest, because two teams
 * whose best guess is +8 are not equally likely to actually be +8. With the cap at 8, a four-game
 * team's rating had a standard error of about 1.4 runs on a real pool, and a forty-game team's
 * about 0.6. The cap at 12 widens both by about a fifth: on the pool of 26 September the residual
 * scale they are read off went from 3.52 runs to 4.29.
 *
 * So what is ranked and shown is the rating less one and a half standard errors: not what a team
 * might be, but what it is confidently worth. It is the "conservative rating" a skill system
 * reports, for the same reason, and it is why a 4-0 club sits behind an 11-1 club that has proved
 * as much over nearly three times the schedule.
 *
 * One, measured rather than picked, with the cap at 8. On the real pool's 2026 year — 59,408
 * out-of-sample games between teams the fit had seen — discounts from a quarter of an error to one
 * and a half were all inside noise against no discount at all: the best, half an error, was +41
 * games net of the 1,349 the two orders disagreed on (1.1σ), and one error was −15 of 2,649
 * (−0.3σ). On the 2027 year the picks were identical to four figures. What the discount changes is
 * the table: thin teams in the national top 100 fell from 18 to 6 on the mature year, and on the
 * current one `MTBA Dawgs Moore 4-0` went from first in the nation to third, behind an 11-1 and a
 * 10-1. One standard error is the plain reading of the thing and costs nothing, so it is not tuned
 * any finer than that.
 *
 * One and a half since 18 November 2026, when the ridge fell to half a game (`SCOUT_SHRINKAGE`). A
 * weaker pull lets a short record's fitted rating run further, and one error no longer held it
 * back. On the model sweep's three reads of the cloud copy of 17 November (`scripts/modelSweep.ts`),
 * clubs of fewer than four games held 7.6%, 1.9% and none of each board's top 25 places on the
 * shipped model of that day. At the ridge of 0.5 and one error they held 16.4%, 6.7% and 2.8%, and
 * in the pool of `confidentRating.test.ts` a club 3-0 by six a game passed one 11-1 by five. At one
 * and a half they hold 12.3%, 4.7% and 1.6%, and the 11-1 club is first again. The chances keep
 * most of what the weaker ridge gained: log loss 0.0021, 0.0070 and 0.0055 lower than that day's
 * model on the boards of September, October and November (z 5.5, 20.0 and 10.7), against 0.0028,
 * 0.0075 and 0.0059 at one error. The owner chose that trade on 18 November 2026.
 *
 * Deliberately not a minimum-games cut-off. A cut-off says a team with nine games does not exist
 * and a team with ten is believed outright; this says a thin record counts for as much as it can
 * support, which is the truth and needs no threshold to argue about.
 */
export const EVIDENCE_STANDARD_ERRORS = 1.5;

/**
 * Team Rankings' ridge: the virtual games each club's rating is played at its league's starting
 * level (`scheduleCommunities.ts`), and the same count in what the evidence reads. A club's
 * weighed games (`effectiveGames`), the discount from its fitted rating to the shown one
 * (`evidenceDiscount`) and its error (`ratingErrorOf`) all read it, so one number says how sure the
 * fit is, as a board carries it (`BoardFit.shrink`). League Standings keeps its own,
 * `DEFAULT_SHRINKAGE`'s 1.5, which nothing here measured.
 *
 * Half a game since 17 November 2026; it was that 1.5 before. The model sweep
 * (`scripts/modelSweep.ts`) read the cloud copy that day on the boards of three months: 1, 8 and
 * 15 September, where the median club had 2.5 weighed games; 1, 8 and 15 October (about 5); and 7
 * November (8.8). It scored 167,544, 160,188 and 15,772 later decided games between two clubs one
 * board lists. Read alone, the ridge best for the chances fell as clubs played: about 1.125 in
 * September, 0.25 to 0.375 in October, 0.15 or less in November. Much of September's preference
 * for a strong ridge was a curve too narrow for a weak one, which more widening for an uncertain
 * pair cures (`MATCHUP_ODDS_ERROR_WEIGHT`). One ridge of 0.5 on that curve lowered the log loss in
 * every month: by 0.0028, 0.0075 and 0.0059 (z 8.2, 22.6 and 12.0, a club's games read together).
 * The margins a board states cost: their squared error rose 7.8%, 2.3% and 0.3%, since a weaker
 * pull lets a thin record's margin run further. The owner chose the chances that day. The next
 * day the owner added a discount of 1.5 errors (`EVIDENCE_STANDARD_ERRORS`), so that a short record
 * does not climb the table on the weaker pull. With it the log loss is 0.0021, 0.0070 and 0.0055
 * lower (z 5.5, 20.0 and 10.7), and the margins' squared error 9.1%, 3.4% and 1.1% higher.
 */
export const SCOUT_SHRINKAGE = 0.5;

/**
 * How far a rating could be off, in runs: `scale / sqrt(games + shrinkage)`.
 *
 * The denominator is the fit's own — a rating stands on its games plus the ridge's virtual ones —
 * and the numerator is the pool's own noise, measured by the fit rather than assumed, because a
 * league of one-run games and a pool of blowouts are not equally uncertain about the same number
 * of games.
 */
export const ratingSpread = (
  games: number,
  residualScale: number,
  shrinkage: number = SCOUT_SHRINKAGE
): number => residualScale / Math.sqrt(Math.max(0, games) + shrinkage);

/**
 * The least residual scale a row's error is read on (`ratingErrorOf`), in runs.
 *
 * A fit reads its scale off its own residuals, the games it fitted, so a pool of few games reads its
 * noise as small and every club in it as proven, and its matchups would come out surer than any
 * real pool's: the seeded pool of the tests (`poolFixture.ts`) read 1.6 to 1.8 runs at the model
 * sweep's cuts. The nationwide pool's scale was 4.29 runs at `RATING_CAP` 12 on 26 September 2026,
 * and the sweep's fits of the cloud copy of 6 November read 4.05, 4.12 and 4.19 at its cuts of 1, 8
 * and 15 September (Actions run 42308023088), where a club had played least, so a real pool's
 * errors are its own and a small pool is read as no surer than a real one.
 */
export const RATING_ERROR_SCALE_FLOOR = 3.5;

/**
 * How far a club's rating on a fit could be off, in runs, as a row carries it (`ratingError`) and a
 * matchup's curve widens by it (`matchupOddsWidth`): `ratingSpread` over its weighed games, on the
 * fit's own scale or `RATING_ERROR_SCALE_FLOOR`, whichever is more.
 */
export const ratingErrorOf = (
  games: number,
  residualScale: number,
  shrinkage: number = SCOUT_SHRINKAGE
): number => ratingSpread(games, Math.max(residualScale, RATING_ERROR_SCALE_FLOOR), shrinkage);

/**
 * The discount one fit applies to its ratings before they are ranked or shown.
 *
 * Built per fit rather than per team, because it needs one thing no team knows on its own: how much
 * evidence an *average* team in this pool has. The discount is centred on that, so the table still
 * means what it meant — the rating of a middling team stays near where the fit put it, about its
 * league's start (`scheduleCommunities.ts`), and "expected margin against an average team" is
 * still a fair reading of it — while a club with less than its share of evidence loses ground and
 * one with more gains a little.
 *
 * Centring is a single constant added to every rating, so it cannot change any order, and
 * `predictMatchup` takes a difference, so it cancels there too. What it buys is that a pool where
 * everybody has played the same amount is left *exactly* as the fit left it, to the last digit —
 * which is right, because when every club has equal evidence, evidence says nothing about which is
 * better. Each piece's average, the mean of its clubs' starting levels, moves by the same constant.
 *
 * Centred over the clubs, and over all of them in the year rather than one page's rows. Not one
 * page's rows, because the pages of a year share a fit and a club's shown rating must not depend on
 * which page it happens to be listed on. And not every fitted node either: two thirds of the nodes
 * in a nationwide year are stand-ins and clubs known from a single line of somebody else's
 * schedule, which nothing ever ranks. Centring on those put the average at two games where the
 * average club has fifteen, and lifted the whole table by a run for no reason anybody could read.
 *
 * One subtraction, the same for a good club and a bad one, and no clamp. Both of those were tried
 * the other way round first and both were wrong. Shrinking *toward* zero from either side reads
 * well — "a thin record is weak evidence of being bad, too" — and inverts the table around zero: a
 * twenty-one-game club at +0.085 moved to −0.689 while one at −0.255 moved to +0.519, so the worse
 * club outranked the better one. Clamping at zero to stop that collapses every club within a
 * standard error of average onto exactly 0 — most of the middle of the table — where the sort falls
 * through to raw margin, which is not opponent-adjusted at all. A fixture caught both.
 */
export const evidenceDiscount = (
  adjusted: Pick<OpponentAdjustedRatings, "games" | "residualScale">,
  /** The clubs to centre on. Every fitted team when left out, which is right for a pool of clubs. */
  centreOn?: Iterable<string>,
  shrinkage: number = SCOUT_SHRINKAGE,
  standardErrors: number = EVIDENCE_STANDARD_ERRORS
): ((rating: number, games: number) => number) =>
  discountAbout(
    discountMiddle(adjusted, centreOn, shrinkage),
    adjusted.residualScale,
    shrinkage,
    standardErrors
  );

/**
 * The centre `evidenceDiscount` measures a club's evidence against: the mean spread
 * (`ratingSpread`) over the clubs it centres on, or over every fitted team when none are named.
 *
 * Its own number, apart from the discount, because a reader with one club's games and none of the
 * pool's cannot rebuild it. A device working out what each of a club's games did to its shown
 * rating holds the club's card and its board, never the nationwide pool the centre is a mean over,
 * so it has to be handed the centre and apply the discount about it (`discountAbout`).
 */
export const discountMiddle = (
  adjusted: Pick<OpponentAdjustedRatings, "games" | "residualScale">,
  centreOn?: Iterable<string>,
  shrinkage: number = SCOUT_SHRINKAGE
): number => {
  let sum = 0;
  let count = 0;
  const note = (games: number) => {
    sum += ratingSpread(games, adjusted.residualScale, shrinkage);
    count += 1;
  };
  if (centreOn) for (const id of centreOn) note(adjusted.games.get(id) ?? 0);
  else adjusted.games.forEach(note);
  return count > 0 ? sum / count : 0;
};

/**
 * The discount about a centre already measured (`discountMiddle`): a rating less `standardErrors`
 * times how far its spread is above the centre, or plus as much where its spread is below it. A
 * spread or centre that is not a number leaves the rating as the fit gave it.
 */
export const discountAbout =
  (
    middle: number,
    residualScale: number,
    shrinkage: number = SCOUT_SHRINKAGE,
    standardErrors: number = EVIDENCE_STANDARD_ERRORS
  ): ((rating: number, games: number) => number) =>
  (rating, games) => {
    const spread = ratingSpread(games, residualScale, shrinkage);
    if (!Number.isFinite(spread) || !Number.isFinite(middle)) return rating;
    return rating - standardErrors * (spread - middle);
  };

/**
 * Each team's games weighed by what each can say about it: `1 - 1 / (shrinkage + the opponent's
 * games)`, over the games the fit read. The count `ratingSpread` is given.
 *
 * A game against a club seen twenty times pins this team's rating against a known one; a game
 * against a stand-in seen once mostly pins the stand-in, which has nothing else to go on, and the
 * ridge leaves this team about `shrinkage / (1 + shrinkage)` of it — a third at the default, 0.6
 * at the 1.5 it was until 17 November 2026 — which is the weight here. So a record of eight wins
 * over one-game stand-ins is thinner evidence than eight over clubs with seasons of their own, and
 * discounted for it. Measured with the app's own fit and discount, the cap then 8 and the ridge
 * 1.5, on the 2027 year of 26 September 2026, over eight cut days: the Brier
 * score of the next week's same-level games improved at every cut, -0.00010 ± 0.00002 pooled over
 * 73,614 games, and margin error by 0.0016 runs; scaling every count down by the pool's average
 * ratio instead, or shuffling which opponent a game was against, gained nothing, so it is the
 * opponents that help.
 *
 * A game whose side the fit did not read is not counted: there is no opponent count to weigh it by.
 */
export const effectiveGames = (
  adjusted: Pick<OpponentAdjustedRatings, "games">,
  pairs: Iterable<readonly [string, string]>,
  shrinkage: number = SCOUT_SHRINKAGE
): Map<string, number> => {
  const effective = new Map<string, number>();
  for (const [a, b] of pairs) {
    const gamesA = adjusted.games.get(a);
    const gamesB = adjusted.games.get(b);
    if (!gamesA || !gamesB) continue;
    effective.set(a, (effective.get(a) ?? 0) + 1 - 1 / (shrinkage + gamesB));
    effective.set(b, (effective.get(b) ?? 0) + 1 - 1 / (shrinkage + gamesA));
  }
  return effective;
};

/*
 * League Standings' bridge to the pool, which club each league team is and what results its
 * forecast is handed, is a module of its own (`teamRankings/leagueBridge.ts`), which League
 * Standings works out as it starts; re-exported here, as the other parts of this file are above,
 * for everything that has always asked this file for it.
 */
import {
  gcLinkYear,
  type GroupIndex,
  hasGcLinks,
  indexGroups,
  type LeagueFixture,
  leagueScoutBridge,
  type LeagueTeamLink,
  linkLeagueTeams,
  NO_SCOUT_TEAM,
  scoreFor,
  type ScoutBridgeResult,
} from "./teamRankings/leagueBridge";
export {
  NO_SCOUT_TEAM,
  PLAYS_UP_ONE,
  clubFitsLevel,
  clubIsPickable,
  finalScoresKey,
  gcAgeLevels,
  gcCarriersOf,
  gcIdsForSeason,
  gcLinkSquadYearIn,
  hasGcLinks,
  leagueFixturesOf,
  leagueScoutBridge,
  leagueStandIns,
  levelsForSeason,
  readPick,
  scoutLinkCandidates,
  seasonsOf,
  withPicksRead,
  yearsForSeason,
} from "./teamRankings/leagueBridge";
export type {
  LeagueFixture,
  LeagueScoutBridge,
  LeagueTeamLink,
  PickRead,
  ScoutBridgeResult,
  ScoutLinkCandidate,
  ScoutLinkHow,
  ScoutLinkRow,
} from "./teamRankings/leagueBridge";

export type LeagueSeasonSnapshot = {
  seasonId: string;
  teams: TeamBase[];
  matchups: Matchup[];
  logs: Record<string, GameLog>;
};

/**
 * Convert every League Standings season in an age group's *entire schedule* — not just completed
 * games — into scout-style games tagged with that age group, resolving each league team into the
 * given global scout pool: onto the club Settings links it to where there is one (see `pool`), and
 * otherwise by name (creating entries the first time a league team name is seen — a team that
 * plays across two seasons in the same age group, e.g. Fall and Spring, resolves to the same scout
 * team both times). A not-yet-final league game comes across as a scheduled entry (no score,
 * same as a manually-logged future game), so its opponent already shows up in the age group ahead
 * of time; a completed one carries its score. Since this runs fresh from live League Standings data
 * on every call, a game that gets finalized there is picked up here as a real result automatically
 * the next time this runs — no separate sync step. Pure — the caller is responsible for loading
 * each season's data and for persisting any newly-created scout teams.
 */

export const deriveLeagueScoutGames = (
  ageGroupId: string,
  seasons: LeagueSeasonSnapshot[],
  scoutTeams: ScoutTeam[],
  /**
   * The squad year of the page these are being carried onto, which is what supplies the year a
   * League Standings date does not carry. Without it every row here reads as dated outside its
   * own season — see `dateInSquadYear`.
   */
  squadYear?: number,
  /**
   * The stored games and the pages, so each league team is carried onto the club Settings links it
   * to — a person's pick, or the one club of its name on this season's pages (`linkLeagueTeams`) —
   * rather than onto whichever club of that name comes first in a nationwide roster.
   *
   * The name alone was not enough, and it cost a game: a Cincinnati 9U league's "Cincinnati Angels
   * Red" went to an 11U club of that name, first in the roster, while the Trash Pandas' pull had
   * the same game against the 9U club. Two pairs of ids, so `dedupeLeagueFixtures` could not see
   * one fixture, and the Trash Pandas were 0-7 against GameChanger's 0-6. A team neither answer
   * reaches still goes by its name, as before.
   */
  pool?: { games: ScoutGame[]; ageGroups: AgeGroup[] },
  /**
   * The ids the stored pool has let go of (`loadRetiredIds`), which no club made here for a league
   * team is minted as. Made here, a club is minted afresh on every pass, but it is a club like any
   * other to whatever reads the pass: a pick of a club folded away found it under the folded
   * club's id and carried its league's games onto it, and adding a game against it on the live
   * page adopted it into the roster under that id (`game.import`).
   */
  retired: RetiredIds = NO_RETIRED
): {
  teams: ScoutTeam[];
  games: ScoutGame[];
  /** The clubs a league game was carried onto because a person picked the club in Settings. */
  pickedClubIds: Set<string>;
  /**
   * The clubs one was carried onto by a name: a guess, or the roster's club of the league team's
   * name. Renaming one of these moves the league's games off it, where a pick holds by id.
   */
  namedClubIds: Set<string>;
  /**
   * Which club each league team was carried onto, by season: what lets the league's "Our team"
   * card be told where its club stands on this page's board (`leagueClubRanksFrom`).
   */
  clubByLeagueTeam: Map<string, Map<string, string>>;
} => {
  let teams = scoutTeams;
  // Every id `teams` holds, counted once when a league team is first looked up by name and kept in
  // step as teams are made, for `resolveOrCreateTeam`, with every id the pool let go of.
  let teamIds: MintedIds | undefined;
  // The clubs made for teams said not to be in Team Rankings whose names this pass has settled.
  const offNamed = new Set<string>();
  const games: ScoutGame[] = [];
  const pickedClubIds = new Set<string>();
  const namedClubIds = new Set<string>();
  const clubByLeagueTeam = new Map<string, Map<string, string>>();

  seasons.forEach(
    ({ seasonId, teams: leagueTeams, matchups: leagueMatchups, logs: leagueLogs }) => {
      const leagueNameById = new Map(leagueTeams.map((team) => [team.id, team.name]));
      const clubByLeagueId = new Map<string, string>();
      const pickedLeagueIds = new Set<string>();
      /*
       * The club under each pick that moved (`readPick`), which the team is carried onto by
       * nothing, its name included, as the bridge uses it for nothing: a club of the team's very
       * name under the old id was found by the name the bridge keeps off it, and the league's
       * games went onto its record.
       */
      const movedByLeagueId = new Map<string, string>();
      if (pool && leagueTeams.length > 0) {
        const fixtures = leagueMatchups.map((matchup) => ({
          away: leagueNameById.get(matchup.away) ?? "",
          home: leagueNameById.get(matchup.home) ?? "",
          date: matchup.date,
        }));
        linkLeagueTeams(
          seasonId,
          pool.ageGroups,
          teams,
          pool.games,
          leagueTeams,
          fixtures
        ).rows.forEach((row) => {
          if (row.movedScoutTeamId) movedByLeagueId.set(row.leagueTeamId, row.movedScoutTeamId);
          if ((row.how !== "picked" && row.how !== "guessed") || !row.scoutTeamId) return;
          clubByLeagueId.set(row.leagueTeamId, row.scoutTeamId);
          if (row.how === "picked") pickedLeagueIds.add(row.leagueTeamId);
        });
      }
      /*
       * A person said these are not in Team Rankings. Their games still count, on a club of their
       * own (`offClubIdFor`): carried by the name, they landed on a club of that name the person
       * had just said they are not, and gave it games it never played.
       */
      const offLeagueIds = new Set(
        leagueTeams.filter((team) => team.scoutTeamId === NO_SCOUT_TEAM).map((team) => team.id)
      );
      const resolvedIdByLeagueId = new Map<string, string>();
      const resolveLeagueTeam = (leagueId: string): string | null => {
        const cached = resolvedIdByLeagueId.get(leagueId);
        if (cached) return cached;
        const club = clubByLeagueId.get(leagueId);
        if (club) {
          resolvedIdByLeagueId.set(leagueId, club);
          return club;
        }
        const name = leagueNameById.get(leagueId);
        if (!name) return null;
        teamIds ??= mintedIds(
          teams.map((team) => team.id),
          retired
        );
        if (offLeagueIds.has(leagueId)) {
          const own = offClubIdFor(name);
          // Made once, and found again by its id where a pass before this one, or the roster, has it.
          if (!teamIds.has(own)) {
            teams = [...teams, { id: own, name: cleanTeamName(name) }];
            teamIds.add(own);
          } else if (!offNamed.has(own)) {
            /*
             * One saved to the roster keeps the league's name. With no league game on the page in
             * view nothing locks its name, so it can be renamed there; then the copies of its
             * games were read against a name the league never gave it, missed, and counted twice.
             * The id is read off the name's key, so a saved name of the same key is the same name
             * written another way, and stands, as a stored name's spelling does everywhere else.
             */
            const index = teams.findIndex((team) => team.id === own);
            const saved = teams[index];
            const named = cleanTeamName(name);
            if (saved && teamNameKey(saved.name) !== teamNameKey(named)) {
              teams = teams.slice();
              teams[index] = { ...saved, name: named };
            }
          }
          offNamed.add(own);
          resolvedIdByLeagueId.set(leagueId, own);
          return own;
        }
        // By id among the clubs of the name, never by the roster's order (`resolveOrCreateTeam`).
        const result = resolveOrCreateTeam(
          name,
          teams,
          teamIds,
          movedByLeagueId.get(leagueId),
          true
        );
        teams = result.teams;
        resolvedIdByLeagueId.set(leagueId, result.teamId);
        return result.teamId;
      };
      // A club of a team's own was carried onto by neither a pick nor a name.
      const noteHow = (leagueId: string, clubId: string) => {
        if (offLeagueIds.has(leagueId)) return;
        (pickedLeagueIds.has(leagueId) ? pickedClubIds : namedClubIds).add(clubId);
      };

      leagueMatchups.forEach((matchup) => {
        const teamAId = resolveLeagueTeam(matchup.away);
        const teamBId = resolveLeagueTeam(matchup.home);
        if (!teamAId || !teamBId) return;
        noteHow(matchup.away, teamAId);
        noteHow(matchup.home, teamBId);

        const log = leagueLogs[matchup.id];
        const awayScore = scoreFor(log, "away");
        const homeScore = scoreFor(log, "home");
        const played = isFinal(log) && Number.isFinite(awayScore) && Number.isFinite(homeScore);

        games.push({
          id: `${LEAGUE_GAME_PREFIX}${seasonId}_${matchup.id}`,
          teamAId,
          teamBId,
          ageGroupId,
          ...(played ? { teamAScore: awayScore, teamBScore: homeScore } : {}),
          date: dateInSquadYear(matchup.date, squadYear),
          // Its start, which orders a day's games in every list here and moves no number. Left
          // off, a league doubleheader listed its second game first and named it as next.
          ...(matchup.startTs ? { startTs: matchup.startTs } : {}),
        });
      });

      // Every team the walk above reached, and the ones Settings links that played nothing yet.
      const carried = new Map(resolvedIdByLeagueId);
      clubByLeagueId.forEach((clubId, leagueId) => {
        if (!carried.has(leagueId)) carried.set(leagueId, clubId);
      });
      clubByLeagueTeam.set(seasonId, carried);
    }
  );

  /*
   * A stand-in a league team was carried onto is that team's club: its games are the league's, and
   * the boards list clubs, not stand-ins, so left one it was fitted and on no board, and League's
   * Our team card found no place for it. Only the ones carried onto lose the mark.
   */
  const carriedOnto = new Set(
    [...clubByLeagueTeam.values()].flatMap((byLeague) => [...byLeague.values()])
  );
  if (teams.some((team) => team.nameOnly && carriedOnto.has(team.id))) {
    teams = teams.map((team) => {
      if (!team.nameOnly || !carriedOnto.has(team.id)) return team;
      const { nameOnly: _standIn, ...club } = team;
      return club;
    });
  }

  return { teams, games, pickedClubIds, namedClubIds, clubByLeagueTeam };
};

/**
 * The teams that actually belong to one age group: those with at least one game tagged to it,
 * played or scheduled. The stored roster stays global — the same club resolves to one entity as it
 * ages up — but a team only *ranks* where it has games, so logging a 10U opponent never drops that
 * team into the 12U ranking, where its results say nothing.
 */
export const teamsInAgeGroup = (
  ageGroupId: string,
  teams: ScoutTeam[],
  games: ScoutGame[]
): ScoutTeam[] => {
  const active = new Set<string>();
  games.forEach((game) => {
    if (game.ageGroupId !== ageGroupId || !countsTowardRating(game)) return;
    active.add(game.teamAId);
    active.add(game.teamBId);
  });
  return teams.filter((team) => active.has(team.id));
};

/**
 * The team names to offer when logging a game in this age group: everyone played in it, everyone
 * played in the age groups it continues from, and everyone whose home level this year is this
 * group's level — a team pulled from GameChanger onto the 9U page is a 9U team before it has
 * played anyone here. Scoped rather than global so a 9U opponent never shows up in the 11U
 * ranking's name list — the two squads share a roster store but play nobody in common.
 */
export const teamNameSuggestions = (
  ageGroupId: string,
  ageGroups: AgeGroup[],
  teams: ScoutTeam[],
  games: ScoutGame[]
): ScoutTeam[] => {
  const chain = new Set(ageGroupChain(ageGroupId, ageGroups));
  const active = new Set<string>();
  games.forEach((game) => {
    if (!chain.has(game.ageGroupId)) return;
    active.add(game.teamAId);
    active.add(game.teamBId);
  });
  const group = ageGroups.find((candidate) => candidate.id === ageGroupId);
  const level = ageGroupLevel(group);
  const year = ageGroupYear(group);
  // Only a group with a year has a pool to be at home in; a legacy group stands alone.
  if (level !== undefined && year !== undefined) {
    const homeLevels = homeLevelsForYear(year, teams, games, ageGroups);
    teams.forEach((team) => {
      if (homeLevels.get(team.id) === level) active.add(team.id);
    });
  }
  // A slot is never offered as a name to log a game against: picking one would attach this
  // game to some other game's unknown opponent.
  return teams.filter((team) => !team.placeholder && active.has(team.id));
};

type WinLoss = { wins: number; losses: number; ties: number };

/**
 * Every team's record in one pass. Asking per team meant a scan of the games for each ranked row,
 * which on a nationwide pool is the table's whole cost several times over.
 */
const recordsFor = (playedGames: ScoutGame[]): Map<string, WinLoss> => {
  const records = new Map<string, WinLoss>();
  const tally = (teamId: string, own: number, opp: number) => {
    let record = records.get(teamId);
    if (!record) {
      record = { wins: 0, losses: 0, ties: 0 };
      records.set(teamId, record);
    }
    if (own > opp) record.wins += 1;
    else if (own < opp) record.losses += 1;
    else record.ties += 1;
  };
  playedGames.forEach((game) => {
    // Each side by its own schedule's score, so a result the two disagree about is each club's own.
    [game.teamAId, game.teamBId].forEach((teamId) => {
      const seen = scoreSeenBy(game, teamId);
      if (seen) tally(teamId, seen.own, seen.opponent);
    });
  });
  return records;
};

const NO_RECORD: WinLoss = { wins: 0, losses: 0, ties: 0 };

// ---------- Levels, pools and cross-age games ----------

type SideLevels = { a?: number; b?: number };

const sideLevelsWith = (game: ScoutGame, index: GroupIndex): SideLevels => {
  const filed = index.level(game.ageGroupId);
  const a = game.ageLevelA ?? filed;
  const b = game.ageLevelB ?? filed;
  return { ...(a === undefined ? {} : { a }), ...(b === undefined ? {} : { b }) };
};

/** The level each side played a game at: recorded on the game, else the filed group's level. */
export const gameSideLevels = (game: ScoutGame, ageGroups: AgeGroup[]): SideLevels =>
  sideLevelsWith(game, indexGroups(ageGroups));

/**
 * Team A's level minus team B's — the age gap the rating model reads, with A in the home seat as
 * every Team Rankings game is passed. Zero when either level is unknown: a game that cannot say
 * who was older is treated as a same-level game rather than guessed at.
 */
const ageGapOf = (levels: SideLevels): number =>
  levels.a === undefined || levels.b === undefined ? 0 : ageGapYears(levels.a, levels.b);

/** Side A's level less side B's in plain years, as a person counts them; 0 when either is unknown. */
const levelsApart = (levels: SideLevels): number =>
  levels.a === undefined || levels.b === undefined ? 0 : levels.a - levels.b;

/** GameChanger's seasons in the order a squad year plays them, so the latest pulled season wins. */
const GC_SEASON_ORDER: Record<string, number> = { fall: 0, winter: 1, spring: 2, summer: 3 };

/** The squad year a link sits in (`gcLinkYear`), for a caller holding the groups themselves. */
export const gcLinkSquadYear = (link: GcTeamLink, ageGroups: AgeGroup[]): number | undefined =>
  gcLinkYear(link, indexGroups(ageGroups));

/**
 * The value seen most often, the lowest winning a tie; undefined when there are none.
 *
 * The first seen used to win one, which made a club's home level, and so the board it is listed
 * on, turn on the order its games are stored in: three games recorded at 9U and three at 10U put
 * it on whichever page its first stored game was played at. The lowest, because the values are age
 * levels and a squad plays up far more often than down, so of two levels it has played as often
 * the younger is the likelier home.
 */
const mostCommon = (values: (number | undefined)[]): number | undefined => {
  const counts = new Map<number, number>();
  values.forEach((value) => {
    if (value !== undefined) counts.set(value, (counts.get(value) ?? 0) + 1);
  });
  let best: number | undefined;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount || (count === bestCount && best !== undefined && value < best)) {
      best = value;
      bestCount = count;
    }
  }
  return best;
};

/**
 * The home-level rule, given a team's own games in the year. GameChanger's word comes first
 * because it is the one source that states a team's level outright; the latest season wins
 * because a squad that was 9U in the fall and is listed 10U in the spring has aged up. Failing a
 * link, what the games recorded for this side; failing that, where the games were filed.
 */
const homeLevelOf = (
  team: ScoutTeam | undefined,
  teamId: string,
  year: number | undefined,
  teamGamesInYear: ScoutGame[],
  index: GroupIndex
): number | undefined => {
  let linked: { order: number; level: number } | undefined;
  for (const link of team?.gcTeams ?? []) {
    if (gcLinkYear(link, index) !== year) continue;
    const level = index.level(link.ageGroupId) ?? link.ageLevel;
    if (level === undefined) continue;
    const order = GC_SEASON_ORDER[(link.season ?? "").trim().toLowerCase()] ?? -1;
    if (!linked || order > linked.order) linked = { order, level };
  }
  if (linked) return linked.level;

  const recorded = mostCommon(
    teamGamesInYear.map((game) => (game.teamAId === teamId ? game.ageLevelA : game.ageLevelB))
  );
  if (recorded !== undefined) return recorded;
  return mostCommon(teamGamesInYear.map((game) => index.level(game.ageGroupId)));
};

/** Home level for every team at once — one pass over the games instead of one per team. */
const homeLevelsForYear = (
  year: number | undefined,
  teams: ScoutTeam[],
  games: ScoutGame[],
  ageGroups: AgeGroup[]
): Map<string, number | undefined> => {
  const index = indexGroups(ageGroups);
  const gamesByTeam = new Map<string, ScoutGame[]>();
  games.forEach((game) => {
    if (index.year(game.ageGroupId) !== year) return;
    [game.teamAId, game.teamBId].forEach((id) => {
      const list = gamesByTeam.get(id);
      if (list) list.push(game);
      else gamesByTeam.set(id, [game]);
    });
  });
  return new Map(
    teams.map((team) => [
      team.id,
      homeLevelOf(team, team.id, year, gamesByTeam.get(team.id) ?? [], index),
    ])
  );
};

/** The page a team is found on: its age group, and that group's level and year for display. */
export type TeamPage = {
  ageGroupId: string;
  level: number | undefined;
  year: number | undefined;
};

/**
 * Where to find each team — the one page in the whole pool that team belongs on.
 *
 * Searching for a club is the one thing the age tabs cannot help with: "Canes Triad Black" is on
 * exactly one page and you have to already know which season and which level to get there, which
 * is the opposite of what searching is for. This answers it once for every team, so a search box
 * can take a name and go.
 *
 * A team's page is its home level in the most recent year it played, rather than the level of any
 * one game: a 9U squad that entered a 10U tournament is a 9U team with a game played up, and
 * landing somebody on the 10U page because of it would be wrong. Most recent, because a club that
 * has been pulled for three seasons should be found where it is now.
 *
 * A team with no page — nothing but games in groups that no longer exist — is absent rather than
 * guessed at. So is a placeholder, which names nobody.
 *
 * A club known only from somebody else's schedule is on the page its games were filed on, read the
 * way any club without a GameChanger link is (`homeLevelOf`: the levels its games recorded for it,
 * else where they were filed). It used to have no page, so no search could find it: the user
 * asked for these to be findable on 28 September 2026, when a club they were looking for was one,
 * known only from its opponents' schedules. It is not ranked there, but its panel opens there with
 * every game it is in.
 */
export const teamPages = (
  teams: ScoutTeam[],
  games: ScoutGame[],
  ageGroups: AgeGroup[]
): Map<string, TeamPage> => {
  const index = indexGroups(ageGroups);
  const pages = new Map<string, TeamPage>();
  if (ageGroups.length === 0) return pages;

  /** Age group by level and year, so a home level can be turned back into a page. */
  const groupAt = new Map<string, AgeGroup>();
  ageGroups.forEach((group) => {
    const level = ageGroupLevel(group);
    const year = ageGroupYear(group);
    groupAt.set(`${level ?? "?"}|${year ?? "?"}`, group);
  });

  // The years each team has games in, and the group of its most recent game as a fallback.
  const yearsByTeam = new Map<string, Set<number | undefined>>();
  const latestGroupByTeam = new Map<string, { at: string; ageGroupId: string }>();
  games.forEach((game) => {
    const year = index.year(game.ageGroupId);
    const at = game.date ?? "";
    [game.teamAId, game.teamBId].forEach((teamId) => {
      const years = yearsByTeam.get(teamId);
      if (years) years.add(year);
      else yearsByTeam.set(teamId, new Set([year]));
      const latest = latestGroupByTeam.get(teamId);
      if (!latest || at > latest.at)
        latestGroupByTeam.set(teamId, { at, ageGroupId: game.ageGroupId });
    });
  });

  // One home-level pass per distinct year rather than one per team.
  const eligible = teams.filter((team) => !team.placeholder);
  const years = new Set<number | undefined>();
  yearsByTeam.forEach((teamYears) => teamYears.forEach((year) => years.add(year)));
  const homeLevels = new Map<number | undefined, Map<string, number | undefined>>();
  years.forEach((year) =>
    homeLevels.set(year, homeLevelsForYear(year, eligible, games, ageGroups))
  );

  eligible.forEach((team) => {
    const teamYears = [...(yearsByTeam.get(team.id) ?? [])];
    if (teamYears.length === 0) {
      // A pulled club with no games in the pool yet, its schedule empty or none of it filed, is
      // still where its link files it: without a page it was offered nowhere, not even to its own
      // GameChanger id pasted into Find a team, as the user found on 28 September 2026. The link
      // of its latest year, and in that year of its latest season, as the home level reads them
      // (`GC_SEASON_ORDER`), not the last in the list: a refreshed link moves to the end of it.
      let linked: { group: AgeGroup; year: number; order: number } | undefined;
      team.gcTeams?.forEach((link) => {
        const group = ageGroups.find((entry) => entry.id === link.ageGroupId);
        const year = gcLinkYear(link, index);
        if (!group || year === undefined) return;
        const order = GC_SEASON_ORDER[(link.season ?? "").trim().toLowerCase()] ?? -1;
        if (
          linked === undefined ||
          year > linked.year ||
          (year === linked.year && order > linked.order)
        )
          linked = { group, year, order };
      });
      if (linked)
        pages.set(team.id, {
          ageGroupId: linked.group.id,
          level: ageGroupLevel(linked.group),
          year: ageGroupYear(linked.group),
        });
      return;
    }
    // The most recent year it played; a group with no year sorts below every year that has one.
    const latestYear = teamYears.reduce((best, year) =>
      best === undefined ? year : year === undefined ? best : Math.max(best, year)
    );
    const level = homeLevels.get(latestYear)?.get(team.id);
    const group = groupAt.get(`${level ?? "?"}|${latestYear ?? "?"}`);
    if (group) {
      pages.set(team.id, {
        ageGroupId: group.id,
        level: ageGroupLevel(group),
        year: ageGroupYear(group),
      });
      return;
    }
    // No page at that level — a team whose only games are filed somewhere unexpected. Its most
    // recent game's own group is where somebody looking for it would actually find its results.
    const fallbackId = latestGroupByTeam.get(team.id)?.ageGroupId;
    const fallback = ageGroups.find((entry) => entry.id === fallbackId);
    if (fallback) {
      pages.set(team.id, {
        ageGroupId: fallback.id,
        level: ageGroupLevel(fallback),
        year: ageGroupYear(fallback),
      });
    }
  });

  return pages;
};

/**
 * A team's home level in a season year: the level of the age group its GameChanger link for that
 * year is filed under (latest season wins: fall < winter < spring < summer within a squad year);
 * else the level its games in that year most often record for it (ageLevelA/B); else the level
 * most of its games that year are filed under; else undefined.
 *
 * "Home" is the level the team belongs to, as opposed to the level of any one game: a 9U squad
 * that enters a 10U tournament is still a 9U team, ranked on the 9U page, with that tournament
 * counted as playing up. `year` undefined asks about the legacy pool of groups with no year.
 */
export const teamHomeAgeLevel = (
  teamId: string,
  year: number | undefined,
  teams: ScoutTeam[],
  games: ScoutGame[],
  ageGroups: AgeGroup[]
): number | undefined => {
  const index = indexGroups(ageGroups);
  const team = teams.find((candidate) => candidate.id === teamId);
  const teamGamesInYear = games.filter(
    (game) =>
      (game.teamAId === teamId || game.teamBId === teamId) && index.year(game.ageGroupId) === year
  );
  return homeLevelOf(team, teamId, year, teamGamesInYear, index);
};

/**
 * How strongly two rows about the same two clubs on the same day say they are one game, or
 * `undefined` when they are two. Callers ask it only of rows already known to share the pair, the
 * date and the rating pool; this is the rest of the question, answered once for both the import
 * (`matchExistingGame`) and the tidy (`collapseSameGames`) so the two cannot drift apart.
 *
 * Rows off one schedule are two games unless they are the same row or one game listed twice:
 * GameChanger does list a game twice, under two ids with the opponent spelled two ways, and then the
 * two rows give the same start (`sameStart`), or give the same result within the hour
 * (`ONE_GAME_WINDOW_MINUTES` says why only then). A doubleheader is two rows at two slots, often
 * exactly an hour apart, and must stay two.
 *
 * Rows off two schedules are the two clubs' copies of what may be one game, and the clock there is
 * only what each coach typed. So, strongest first: starts within the hour and the same result; the
 * very same start with a result still to come on one side; the same result whatever the clocks
 * say (1,213 such pairs off two schedules in the pool of 24 September 2026, against 7 in the same
 * search a week off); starts within the hour with a result still to come on one side; starts
 * within the hour whose scorekeepers disagree. A result that agrees outranks a slot that merely
 * has none yet, so a copy posted between the two games of a doubleheader goes to the game it
 * reports rather than the empty slot nearer its clock — except at the very same start, since
 * nobody plays two games at once, and a doubleheader whose second game ended by the first one's
 * score lost a result to the far one. With no start on one side the result is all there is: the
 * same result, or no result yet, is one game, a copy with a result is placed before one without,
 * and two results that contradict are a doubleheader.
 */
export type SameGameEvidence = {
  /** Higher is stronger; see `EVIDENCE`. */
  strength: number;
  /** Minutes between the two starts, or Infinity when either has none — nearer wins a tie. */
  gap: number;
};

export const EVIDENCE = {
  /** One schedule's own game id: the same row, pulled again. */
  sameRow: 9,
  /** Two schedules within the hour and the same result; one schedule at the same start. */
  togetherScored: 8,
  /** Two schedules at the very same start, with a result still to come on one side or both. */
  sameStartUnplayed: 7,
  /** Two schedules' same result at any start. */
  sameResult: 6,
  /** Two schedules within the hour, with a result still to come on one side or both. */
  together: 5,
  /**
   * One schedule's two rows within the hour with the same result: that schedule listing one game
   * twice, as far as it alone can say. Below every link between the two schedules that agrees or
   * waits on a result, so where the other club lists two games at the two slots its testimony is
   * heard first: two mercy-rule wins an hour apart, 10-0 each, with the other club's two rows still
   * unscored, stayed one game while this came first.
   */
  listedTwice: 4,
  /** Two schedules within the hour, with two different results. */
  scoredApart: 3,
  /**
   * No start on one side, and a result on only one. Above a pair with no result, because the
   * scored row fits fewer games: taken second, an unscored all-day copy took the only game the
   * scored one could be, and the count then joined the scored one to a game it contradicted.
   */
  untimedOneResult: 2,
  /** No start on one side, and no result on either. */
  untimedUnplayed: 1,
} as const;

const scoredGame = (game: ScoutGame): boolean =>
  game.teamAScore !== undefined && game.teamBScore !== undefined;

/** Both scored, and the same result read from either seat. */
const sameResultAs = (row: ScoutGame, other: ScoutGame): boolean =>
  scoredGame(row) &&
  scoredGame(other) &&
  scoreOf(other, row.teamAId) === row.teamAScore &&
  scoreOf(other, row.teamBId) === row.teamBScore;

export const sameGameEvidence = (
  row: ScoutGame,
  other: ScoutGame
): SameGameEvidence | undefined => {
  const gap = minutesApart(row.startTs, other.startTs) ?? Infinity;
  const at = (strength: number): SameGameEvidence => ({ strength, gap });
  const bothScored = scoredGame(row) && scoredGame(other);
  const same = sameResultAs(row, other);

  const source = row.source;
  if (source && other.source && other.source.teamId === source.teamId) {
    if (other.source.gameId === source.gameId) return at(EVIDENCE.sameRow);
    if (sameStart(row.startTs, other.startTs)) return at(EVIDENCE.togetherScored);
    if (startsWithinTheHour(row.startTs, other.startTs) && same) return at(EVIDENCE.listedTwice);
    return undefined;
  }

  const bothTimed = row.startTs !== undefined && other.startTs !== undefined;
  if (bothTimed) {
    const near = startsWithinTheHour(row.startTs, other.startTs);
    if (near && same) return at(EVIDENCE.togetherScored);
    if (!bothScored && sameStart(row.startTs, other.startTs)) return at(EVIDENCE.sameStartUnplayed);
    if (same) return at(EVIDENCE.sameResult);
    if (near) return at(bothScored ? EVIDENCE.scoredApart : EVIDENCE.together);
    return undefined;
  }
  if (bothScored) return same ? at(EVIDENCE.sameResult) : undefined;
  return at(
    scoredGame(row) || scoredGame(other) ? EVIDENCE.untimedOneResult : EVIDENCE.untimedUnplayed
  );
};

/** Within the hour and not contradicting: all a schedule-only record takes back (`mayTakeRow`). */
const agreesWithinTheHour = (evidence: SameGameEvidence): boolean =>
  evidence.gap <= ONE_GAME_WINDOW_MINUTES &&
  (evidence.strength === EVIDENCE.togetherScored ||
    evidence.strength === EVIDENCE.sameStartUnplayed ||
    evidence.strength === EVIDENCE.together);

const strongerEvidence = (a: SameGameEvidence, b: SameGameEvidence): boolean =>
  a.strength !== b.strength ? a.strength > b.strength : a.gap < b.gap;

/**
 * Same pair (either order) on the same date in the same pool — what a re-pull or the other team's
 * copy of a game matches. Unlike `findDuplicateGame`, the score is exactly what may have changed: a
 * scheduled game is now final, or the other side's schedule reports the same result from its seat.
 * The pool rather than the group, because the two sides of a cross-age game file it under
 * different pages.
 *
 * Of the rows that could be it, the one `sameGameEvidence` rates strongest, the nearer start
 * breaking a tie. `accept` lets a caller pass over rows it has already spoken for: an import that
 * matched one of a schedule's rows to a game should not match a second row off that schedule to it
 * as well, since one schedule lists one game once.
 */
export const matchExistingGame = (
  candidate: ScoutGame,
  games: ScoutGame[],
  ageGroups: AgeGroup[],
  accept: (game: ScoutGame) => boolean = () => true
): ScoutGame | null => {
  const pool = new Set(rankingPoolGroupIds(candidate.ageGroupId, ageGroups));
  const pairKey = pairKeyOf(candidate);
  const date = candidate.date ?? "";

  let best: { evidence: SameGameEvidence; game: ScoutGame } | null = null;
  for (const game of games) {
    if (game.id === candidate.id || !pool.has(game.ageGroupId)) continue;
    if (pairKeyOf(game) !== pairKey || (game.date ?? "") !== date) continue;
    const evidence = sameGameEvidence(candidate, game);
    if (!evidence || !accept(game)) continue;
    if (!best || strongerEvidence(evidence, best.evidence)) best = { evidence, game };
    if (evidence.strength === EVIDENCE.sameRow) break;
  }
  return best ? best.game : null;
};

/**
 * A row's place in the rating pool, so two copies of a cross-age game — each side files it under
 * its own page — land in one bucket. A group with no year stands alone, as `rankingPoolGroupIds`
 * has it.
 */
const poolKeyFor = (ageGroupId: string, index: GroupIndex): string => {
  const year = index.year(ageGroupId);
  return year === undefined ? `g${ageGroupId}` : `y${year}`;
};

/**
 * The record a game keeps of a row folded into it (`ScoutGame.alsoRows`): the schedule and id, the
 * start, the day where it is not the game's, the score as the row's own schedule gave it, and the
 * club the owner said it faced (Same team as). A score the row had only borrowed from the other club's schedule
 * (`scoreFromB`) is not its own and is not kept. Undefined for a row with no schedule behind it — a
 * league fixture or a game typed in — which has nothing to be found by.
 */
export const recordOf = (holder: ScoutGame, row: ScoutGame): FoldedRow | undefined => {
  if (!row.source) return undefined;
  const onSideB = row.teamAId === holder.teamBId && holder.teamAId !== holder.teamBId;
  const own = !row.scoreFromB && !row.scoreFromTwin && scoredGame(row);
  return {
    teamId: row.source.teamId,
    gameId: row.source.gameId,
    ...(row.startTs ? { startTs: row.startTs } : {}),
    ...(row.date && row.date !== holder.date ? { date: row.date } : {}),
    ...(own ? { ownScore: row.teamAScore!, opponentScore: row.teamBScore! } : {}),
    ...(onSideB ? { onSideB: true } : {}),
    ...(row.namedByAvatar === undefined ? {} : { namedByAvatar: row.namedByAvatar }),
    ...(row.typedAs === undefined ? {} : { typedAs: row.typedAs }),
  };
};

/** A folded row stood back up as the row it was: its own club on side A, as a pulled row has it. */
export const rowOfRecord = (holder: ScoutGame, record: FoldedRow): ScoutGame => {
  const [own, other] = record.onSideB
    ? [holder.teamBId, holder.teamAId]
    : [holder.teamAId, holder.teamBId];
  const [ownLevel, otherLevel] = record.onSideB
    ? [holder.ageLevelB, holder.ageLevelA]
    : [holder.ageLevelA, holder.ageLevelB];
  return {
    id: gcRowId(record.teamId, record.gameId),
    teamAId: own,
    teamBId: other,
    ageGroupId: holder.ageGroupId,
    ...((record.date ?? holder.date) ? { date: record.date ?? holder.date } : {}),
    ...(record.startTs ? { startTs: record.startTs } : {}),
    ...(record.ownScore !== undefined && record.opponentScore !== undefined
      ? { teamAScore: record.ownScore, teamBScore: record.opponentScore }
      : {}),
    ...(ownLevel === undefined ? {} : { ageLevelA: ownLevel }),
    ...(otherLevel === undefined ? {} : { ageLevelB: otherLevel }),
    ...(holder.season ? { season: holder.season } : {}),
    ...(record.namedByAvatar === undefined ? {} : { namedByAvatar: record.namedByAvatar }),
    ...(record.typedAs === undefined ? {} : { typedAs: record.typedAs }),
    source: { kind: "gamechanger", teamId: record.teamId, gameId: record.gameId },
  };
};

/**
 * A claimed row stood back up as its own schedule filed it: against the team its name gave
 * (`FoldedRow.filedAgainst`), at the level the name gave, rather than against the club whose own
 * schedule claimed it. A row with no such record stands up as `rowOfRecord` has it.
 */
export const filedRowOf = (holder: ScoutGame, record: FoldedRow): ScoutGame =>
  asFiled(rowOfRecord(holder, record), record);

/**
 * Whether `record` is a claim filed against the very team it faces in `holder`: a stand-in its row
 * was filed against, merged since into the club whose copy claimed it (`withFiledRepointed`), by
 * hand or with the club's other squad. The name is that club's now, so the row is where its name
 * says, as a row filed against the club by name is. It stays a claim, so a re-pull does not read
 * it as a fold with nothing to say where it was filed (`FoldedRow.filedAgainst`), but it is not a
 * claim the schedules can take back: there is no other team for it to go back to.
 */
export const isSettledClaim = (holder: ScoutGame, record: FoldedRow): boolean =>
  record.filedAgainst !== undefined &&
  record.filedAgainst === (record.onSideB ? holder.teamAId : holder.teamBId);

/**
 * Whether `record` is the claim the namesake join made (`ScoutGame.joinedFrom`): the side B club's
 * own row of a game whose own row named that club, held as a claim so it can go back. Every step
 * but the join reads it as that club's own row of the game, as it reads a settled claim: the claim
 * step leaves it to the join, the regroup keeps its schedule on record, and the steps that move a
 * copy to a namesake read the club's own schedule as holding it. Read as an ordinary claim, the
 * claim step weighed it by its own rules and could give it back while the join held the row named,
 * and the two would take turns with it.
 */
export const isJoinedClaim = (holder: ScoutGame, record: FoldedRow): boolean =>
  holder.joinedFrom !== undefined && record.filedAgainst !== undefined && record.onSideB === true;

/**
 * A claim the rest of the tidy reads as the club's own row in the copy: settled on the club it
 * faces (`isSettledClaim`), or the namesake join's (`isJoinedClaim`).
 */
export const isHeldAsOwn = (holder: ScoutGame, record: FoldedRow): boolean =>
  isSettledClaim(holder, record) || isJoinedClaim(holder, record);

/**
 * A game the namesake join made (`ScoutGame.joinedFrom`), as its own row's schedule filed it: back
 * against the stand-in the row named, at the level the name gave (`joinedFromLevel`), with the
 * other club's rows, its schedule on record, its score beside this one's and any score it lent
 * taken out, and this club's own other rows kept. What the join puts back when the schedules stop
 * bearing it out, and what deleting the other club leaves (`withoutClub`): the row is in the other
 * club's game only because the join read it so, and its own schedule never named that club. The
 * same game when no join made it.
 */
export const unjoinedRow = (game: ScoutGame): ScoutGame => {
  if (game.joinedFrom === undefined) return game;
  const { joinedFrom, joinedFromLevel, ...unmarked } = game;
  const theirs = (game.alsoRows ?? []).filter((record) => record.onSideB === true);
  const theirSchedules = new Set(theirs.map((record) => record.teamId));
  const ours = (game.alsoRows ?? []).filter((record) => record.onSideB !== true);
  const onRecord = (game.alsoFrom ?? []).filter((schedule) => !theirSchedules.has(schedule));
  const {
    alsoRows: _rows,
    alsoFrom: _from,
    reportedByB: _reported,
    scoreFromB,
    teamAScore,
    teamBScore,
    ageLevelB: _level,
    ...rest
  } = unmarked;
  return {
    ...rest,
    teamBId: joinedFrom,
    ...(scoreFromB || teamAScore === undefined || teamBScore === undefined
      ? {}
      : { teamAScore, teamBScore }),
    ...(joinedFromLevel === undefined ? {} : { ageLevelB: joinedFromLevel }),
    ...(ours.length > 0 ? { alsoRows: ours } : {}),
    ...(onRecord.length > 0 ? { alsoFrom: onRecord } : {}),
  };
};

/** `row`, a claimed record stood up against its holder, put back against the team it named. */
const asFiled = (row: ScoutGame, record: FoldedRow): ScoutGame => {
  if (record.filedAgainst === undefined || record.filedAgainst === row.teamAId) return row;
  const { ageLevelB: _level, ...rest } = row;
  return {
    ...rest,
    teamBId: record.filedAgainst,
    ...(record.filedLevel === undefined ? {} : { ageLevelB: record.filedLevel }),
  };
};

/**
 * `record` carrying the claim `from` holds, where it holds one and `record` does not, and the name
 * `from` was typed as (`FoldedRow.typedAs`), where it kept one: the name and where it filed the row
 * go together. In `recordOf`'s order, the name before the claim, which the tidy compares records in.
 */
const withClaimOf = (record: FoldedRow, from: FoldedRow | undefined): FoldedRow => {
  const claimed = from?.filedAgainst !== undefined && record.filedAgainst === undefined;
  const typedAs = from?.typedAs ?? record.typedAs;
  if (!claimed && typedAs === record.typedAs) return record;
  const { typedAs: _typed, filedAgainst, filedLevel, ...rest } = record;
  const [against, level] = claimed
    ? [from!.filedAgainst, from!.filedLevel]
    : [filedAgainst, filedLevel];
  return {
    ...rest,
    ...(typedAs === undefined ? {} : { typedAs }),
    ...(against === undefined
      ? {}
      : { filedAgainst: against, ...(level === undefined ? {} : { filedLevel: level }) }),
  };
};

/**
 * A result on the row being dropped fills a blank on the one kept; a result already there stands,
 * unless it was only borrowed from side B and the row dropped is side A's own word for it. A fill
 * is marked as the dropped row's (`scoreFromTwin`), or side B's where that is what the dropped row
 * carried, so it goes with that row if the two turn out to be two games.
 */
const filledFrom = (keep: ScoutGame, drop: ScoutGame): ScoutGame => {
  if (!scoredGame(drop)) return keep;
  const dropOwn = !drop.scoreFromB && !drop.scoreFromTwin;
  if (scoredGame(keep) && !(keep.scoreFromB && dropOwn)) return keep;
  const { scoreFromB: _borrowed, scoreFromTwin: _twin, ...rest } = keep;
  return {
    ...rest,
    teamAScore: scoreOf(drop, keep.teamAId),
    teamBScore: scoreOf(drop, keep.teamBId),
    ...(drop.scoreFromB ? { scoreFromB: true } : { scoreFromTwin: true }),
  };
};

/**
 * `keep`, with `drop` and every row folded into it put on record (`alsoFrom` names the schedules,
 * `alsoRows` keeps each row whole). A newer record of a row replaces an older one.
 *
 * A fold removes a row, and with it the fact that the schedule it came off listed this game. That
 * fact is what the count in `sameGameGroups` reads: without it, a game that has taken the other
 * club's copy still looks like a game only one schedule listed, and the next pass hands it that
 * club's other game of the day as well. On the pool of 24 September 2026 that took a 12-3 win of
 * Bulls-Baker's into a 6-3 against the same club, once the two copies of the 6-3 had been folded.
 * Unchanged, and the same object, when there is nothing new to record.
 */
export const withSchedulesOf = (keep: ScoutGame, drop: ScoutGame): ScoutGame => {
  const own = keep.source?.teamId;
  const schedules = new Set(keep.alsoFrom ?? []);
  const addedSchedules = [
    ...new Set(
      [drop.source?.teamId, ...(drop.alsoFrom ?? [])].filter(
        (source): source is string =>
          source !== undefined && source !== own && !schedules.has(source)
      )
    ),
  ];
  const incoming = [
    recordOf(keep, drop),
    ...(drop.alsoRows ?? []).map((record) => recordOf(keep, rowOfRecord(drop, record))),
  ].filter(
    (record): record is FoldedRow =>
      record !== undefined && gcRowId(record.teamId, record.gameId) !== keep.id
  );
  const rows = new Map(
    (keep.alsoRows ?? []).map((record) => [gcRowId(record.teamId, record.gameId), record])
  );
  let rowsChanged = false;
  incoming.forEach((incomingRecord) => {
    const id = gcRowId(incomingRecord.teamId, incomingRecord.gameId);
    const before = rows.get(id);
    // A re-pull's newer record of a claimed row is still the claim (`FoldedRow.filedAgainst`).
    const record = withClaimOf(incomingRecord, before);
    if (before && JSON.stringify(before) === JSON.stringify(record)) return;
    rows.set(id, record);
    rowsChanged = true;
  });
  if (addedSchedules.length === 0 && !rowsChanged) return keep;
  return {
    ...keep,
    ...(addedSchedules.length > 0
      ? { alsoFrom: [...(keep.alsoFrom ?? []), ...addedSchedules] }
      : {}),
    ...(rowsChanged ? { alsoRows: [...rows.values()] } : {}),
  };
};

/**
 * `keep` with the score side B's own copy of the game gave (`reportedByB`), or undefined when
 * `drop` is not that: a row off another schedule whose own club — its side A — is `keep`'s side B.
 *
 * Side B's score goes beside side A's rather than over it, and fills side A's only where side A
 * has posted nothing yet, marked as borrowed (`scoreFromB`) so it goes with side B's row. Each
 * club's page and record then read its own schedule, and the rating both (`ratedMargin`). A copy
 * with no score of its own says nothing and leaves the game as it was.
 */
export const withSideBReport = (keep: ScoutGame, drop: ScoutGame): ScoutGame | undefined => {
  if (drop.source === undefined || keep.teamAId === keep.teamBId) return undefined;
  if (drop.teamAId !== keep.teamBId) return undefined;
  if (!scoredGame(drop) || drop.scoreFromB) return keep;
  const report = {
    teamAScore: scoreOf(drop, keep.teamAId)!,
    teamBScore: scoreOf(drop, keep.teamBId)!,
  };
  const fill = !scoredGame(keep) || keep.scoreFromB === true;
  const known =
    keep.reportedByB?.teamAScore === report.teamAScore &&
    keep.reportedByB.teamBScore === report.teamBScore;
  if (
    known &&
    (!fill || (keep.teamAScore === report.teamAScore && keep.teamBScore === report.teamBScore))
  ) {
    return keep;
  }
  return {
    ...keep,
    ...(fill ? { ...report, scoreFromB: true } : {}),
    reportedByB: report,
  };
};

/**
 * Whether a game may take a row off a schedule it already has on record.
 *
 * A game takes one row off each schedule, so a row off a schedule already on record is one of
 * three things. The same row pulled again. The same game that schedule has since listed twice, or
 * entered again under a new id after deleting the first — read off the record, which keeps the
 * row's start and score (`sameGameEvidence` between the two). Or another game. A record from before
 * rows were kept (`alsoFrom` alone) cannot say, and there a row is taken back only when it starts
 * within the hour of the game and agrees with it, gives its result whatever the clocks say, or
 * starts at its very start whatever it says — the folded row coming back, which is what 21 of the
 * 23 results listed twice that way in the pool of 24 September 2026 were, and what a game joined
 * before as two coaches' different scores at one start is. The same result far off is what two
 * schedules' copies of one game give 1,213 times in that pool, against 7 a week off; turned away,
 * a game settled from a placeholder with no start stood beside the same result hours out, and
 * counted twice. A different result far off stays out: that is the other game of the day, which a
 * schedule on record was kept to show (`alsoFrom`).
 */
export const mayTakeRow = (
  game: ScoutGame,
  row: ScoutGame,
  evidence: SameGameEvidence
): boolean => {
  const schedule = row.source?.teamId;
  if (schedule === undefined || game.source?.teamId === schedule) return true;
  const named = (game.alsoRows ?? []).filter((record) => record.teamId === schedule);
  if (named.length > 0) {
    return named.some(
      (record) =>
        gcRowId(record.teamId, record.gameId) === row.id ||
        sameGameEvidence(row, rowOfRecord(game, record)) !== undefined
    );
  }
  if ((game.alsoFrom ?? []).includes(schedule)) {
    return (
      agreesWithinTheHour(evidence) ||
      evidence.strength === EVIDENCE.sameResult ||
      sameStart(row.startTs, game.startTs)
    );
  }
  return true;
};

/** Adds a sentence to a note once, so a fold the tidy makes again on every run is written once. */
export const withNote = (note: string | undefined, sentence: string): string =>
  note && note.includes(sentence) ? note : [note, sentence].filter(Boolean).join(" ");

/**
 * What folding `drop` into `keep` leaves on `keep`. The row goes on record (`withSchedulesOf`) and a
 * start fills a missing start. The other club's own copy leaves its score beside this one's
 * (`withSideBReport`). A copy off side A's own schedules — the same game listed twice, or another
 * of its ids — fills a blank result, and one that scores the game differently goes into the note,
 * "Also reported", as the import words it; two that agree leave no note, since there is nothing to
 * say.
 */
const foldedInto = (keep: ScoutGame, drop: ScoutGame): ScoutGame => {
  const recorded = withSchedulesOf(keep, drop);
  let next = withSideBReport(recorded, drop) ?? filledFrom(recorded, drop);
  /*
   * A missing start is filled only from the same schedule's own copy. Another schedule's start is
   * that coach's clock, and the next regroup would read it as this schedule's: an all-day win
   * given the other club's 2pm start then sat at the very start of this club's real 2pm game, and
   * the two folded into one.
   */
  const ownSchedule = drop.source !== undefined && drop.source.teamId === keep.source?.teamId;
  if (next.startTs === undefined && drop.startTs !== undefined && ownSchedule) {
    next = { ...next, startTs: drop.startTs };
  }
  const sideA = withSideBReport(keep, drop) === undefined;
  if (
    sideA &&
    scoredGame(keep) &&
    scoredGame(drop) &&
    !keep.scoreFromB &&
    !keep.scoreFromTwin &&
    !drop.scoreFromB &&
    !drop.scoreFromTwin &&
    !sameResultAs(keep, drop)
  ) {
    const theirs = `${scoreOf(drop, keep.teamAId)}-${scoreOf(drop, keep.teamBId)}`;
    next = { ...next, note: withNote(next.note, `Also reported ${theirs}.`) };
  }
  return next;
};

/**
 * What pairing two copies off two schedules is worth to `planDay`, by the evidence between them.
 *
 * A result that agrees is the strongest evidence there is: two games between two clubs on one day
 * end by the same score about one time in eighty (`ONE_GAME_WINDOW_MINUTES`). So the same result
 * within the hour is worth most, and past the hour it fades — the nearer of two games with that
 * score is the likelier — but never below the very same start with a result still to come, which
 * comes next; then within the hour with a result still to come, nearer worth more; then no start
 * on one side; and last two scorekeepers who disagree within the hour, worth only a little more
 * than two games, so never enough to outbid a result that agrees.
 *
 * A copy with a result goes to the game it repeats rather than to a blank game beside it, however
 * near, because of what each does while the other club has not posted: taken for the blank game,
 * the result counted twice — on the pool of 24 September 2026 a 9U club with four games was
 * charged a 9-12 loss twice, the club that beat it listing one game at 12:30 and a blank at 19:00
 * and the loser one at 18:30 — and stayed counted twice for good if that blank was a slot never
 * played; taken for the game it repeats, the worst is a result missing until it is posted, and
 * once both clubs have scored everything the same result within the hour puts every copy where
 * it belongs.
 */
const PAIRING_WORTH: Record<number, number> = {
  [EVIDENCE.togetherScored]: 100,
  [EVIDENCE.sameStartUnplayed]: 80,
  [EVIDENCE.together]: 60,
  [EVIDENCE.untimedOneResult]: 42,
  [EVIDENCE.untimedUnplayed]: 40,
  [EVIDENCE.scoredApart]: 10,
};
/**
 * One schedule's two rows within the hour with the same result, taken as that schedule listing the
 * game twice: worth less than any pairing of a row with a copy of its own off the other schedule,
 * so where the other club lists a game for each row the doubleheader stays two games — two
 * mercy-rule 10-0 wins an hour apart were one while this came first, and so was a doubleheader
 * whose other copy of game 1 was all day and blank — and more than two rows left on their own, so a
 * schedule that lists one game twice against a club that lists it once, or not at all, is one game.
 */
const LISTED_TWICE_WORTH = 30;
/**
 * Two scorekeepers who disagree at the very same start: one game, as nobody plays two at once —
 * worth more than a copy with no start, which it lost to while it was worth only a dispute an hour
 * apart, counting the one game twice.
 */
const SAME_START_DISPUTE_WORTH = 50;
/**
 * How far apart two scores can be and still read as two scorekeepers' accounts of one game. Of the
 * 131 games two schedules scored differently in the pool of 24 September 2026, 94 were a single
 * run apart and 117 within four. A wider dispute is still one game where nothing reads better —
 * the rest of those were mostly one entry's slip, 13-6 written from the wrong seat as 6-13, or 20
 * typed for 11 — but it is worth no more than the least of disputes, at the same start or not, and
 * is no reason to keep a result off a blank game (`lendsTwice`). Read at full worth, a 4-4 at the
 * same start as a 0-10 on a clock an hour out took the 0-10 from the game it was; read as the
 * 4-4's game, a 0-10 an hour away left one club's 0-10, listed twice, counted twice.
 *
 * Where one side is only a stand-in whose name says nothing of the other club, the bar is the same
 * and there it is the whole allowance: a wider dispute is not settled into the other club's copy
 * at all (`resolveSlotGames`).
 */
export const CLOSE_DISPUTE_RUNS = 4;
const DAY_MINUTES = 24 * 60;
const nearness = (gap: number): number =>
  gap <= ONE_GAME_WINDOW_MINUTES
    ? Math.round((20 * (ONE_GAME_WINDOW_MINUTES - gap)) / ONE_GAME_WINDOW_MINUTES)
    : 0;

/**
 * Past this, `planDay` leaves the day to the links rather than weigh every reading of it: the
 * busiest day in the pool of 24 September 2026 had four rows on one schedule, and a day at these
 * limits — five rows a side, three of each schedule's neighbours possibly one game listed twice —
 * took 18 milliseconds to weigh.
 */
const PLAN_MAX_COPIES = 5;
const PLAN_MAX_LISTED_TWICE = 3;

/**
 * The day's games as the best account of both schedules at once, or undefined for a day it does
 * not plan — rows with no schedule behind them, or three schedules — which the links settle.
 *
 * Each schedule's rows at one start are one game (nobody plays two at once). Then every way of
 * reading the day is weighed whole: which of one schedule's same results within the hour are the
 * game listed twice, and which copy off the other schedule each game takes, the timed ones in
 * both schedules' order — first with first, whatever either clock says, since a coach lists the
 * games in the order they were played — and the untimed ones wherever they fit. The best total
 * (`PAIRING_WORTH`) wins; a tie goes to more pairings, then to the nearer starts, then to the rows'
 * ids, so the same day reads the same way whatever order its rows came in.
 *
 * Taking the strongest link first could not do this: it lost a result wherever the strongest single
 * link was the wrong one for the day — game 1's score repeated in game 2 an hour on, a clock
 * exactly an hour out, a copy listed twice beside a slot of its own — and each rule added to rank
 * one link over another moved the loss to another day's shape.
 */
const planDay = (bucket: ScoutGame[]): DayReading | undefined => {
  const schedules: string[] = [];
  for (const row of bucket) {
    const schedule = row.source?.teamId;
    if (schedule === undefined) return undefined;
    if (!schedules.includes(schedule)) schedules.push(schedule);
  }
  if (schedules.length > 2) return undefined;
  schedules.sort();

  type Copy = { rows: number[]; rep: number; start: number | undefined; legacy: Set<string> };
  // By id rather than by place in the bucket, which is the order the rows were pulled in: a copy
  // read through whichever row came first read the same day two ways.
  const byId = (x: number, y: number) =>
    bucket[x]!.id < bucket[y]!.id ? -1 : bucket[x]!.id > bucket[y]!.id ? 1 : 0;
  const copyOf = (rows: number[]): Copy => {
    const sorted = rows.slice().sort((x, y) => x - y);
    const rep =
      sorted.filter((row) => scoredGame(bucket[row]!)).sort(byId)[0] ??
      sorted.slice().sort(byId)[0]!;
    const starts = sorted
      .map((row) => startMinuteOf(bucket[row]!.startTs))
      .filter((start): start is number => start !== undefined);
    return {
      rows: sorted,
      rep,
      start: starts.length > 0 ? Math.min(...starts) : undefined,
      legacy: new Set(sorted.flatMap((row) => bucket[row]!.alsoFrom ?? [])),
    };
  };
  const byStart = (a: Copy, b: Copy) =>
    a.start === undefined
      ? b.start === undefined
        ? a.rows[0]! - b.rows[0]!
        : 1
      : b.start === undefined
        ? -1
        : a.start - b.start;

  /** A schedule's rows as copies: one per start, one per row with none; and where two may be one. */
  const copiesOf = (schedule: string) => {
    const atStart = new Map<string, number[]>();
    const untimed: number[][] = [];
    bucket.forEach((row, at) => {
      if (row.source?.teamId !== schedule) return;
      const minute = startMinuteOf(row.startTs);
      const key = minute !== undefined ? `m${minute}` : row.startTs ? `s${row.startTs}` : undefined;
      if (key === undefined) {
        untimed.push([at]);
        return;
      }
      const list = atStart.get(key);
      if (list) list.push(at);
      else atStart.set(key, [at]);
    });
    const copies = [...atStart.values(), ...untimed].map(copyOf).sort(byStart);
    const twice: number[] = [];
    for (let at = 0; at + 1 < copies.length; at += 1) {
      const [x, y] = [copies[at]!, copies[at + 1]!];
      if (x.start === undefined || y.start === undefined) continue;
      if (sameGameEvidence(bucket[x.rep]!, bucket[y.rep]!) !== undefined) twice.push(at);
    }
    return { copies, twice };
  };

  /** Every reading of one schedule's rows: which neighbouring copies are one game listed twice. */
  const readings = (schedule: string | undefined): { copies: Copy[]; twice: number }[] => {
    if (schedule === undefined) return [{ copies: [], twice: 0 }];
    const { copies, twice } = copiesOf(schedule);
    if (copies.length > PLAN_MAX_COPIES || twice.length > PLAN_MAX_LISTED_TWICE) return [];
    const out: { copies: Copy[]; twice: number }[] = [];
    for (let mask = 0; mask < 1 << twice.length; mask += 1) {
      const joinNext = new Set(twice.filter((_, bit) => (mask >> bit) & 1));
      const runs: Copy[][] = [];
      copies.forEach((copy, at) => {
        if (at > 0 && joinNext.has(at - 1)) runs[runs.length - 1]!.push(copy);
        else runs.push([copy]);
      });
      // One game listed more than twice has to be the same game read from every pair of its rows.
      const whole = runs.every((run) =>
        run.every((x, i) =>
          run
            .slice(i + 1)
            .every((y) => sameGameEvidence(bucket[x.rep]!, bucket[y.rep]!) !== undefined)
        )
      );
      if (!whole) continue;
      out.push({
        copies: runs.map((run) => copyOf(run.flatMap((copy) => copy.rows))).sort(byStart),
        twice: joinNext.size,
      });
    }
    return out;
  };

  /**
   * A schedule on record without its row (from before rows were kept) is a copy not here to
   * compare. A schedule on record on both is one taken twice, and two games that each hold the
   * other's schedule already hold a copy each.
   */
  const recordsAllow = (x: Copy, y: Copy): boolean => {
    const [xSchedule, ySchedule] = [sourceOfRow(bucket[x.rep]!), sourceOfRow(bucket[y.rep]!)];
    if (x.legacy.has(ySchedule) && y.legacy.has(xSchedule)) return false;
    return ![...x.legacy].some((schedule) => y.legacy.has(schedule));
  };
  const worthOfEvidence = (evidence: SameGameEvidence): number => {
    if (evidence.strength === EVIDENCE.sameResult) {
      return Number.isFinite(evidence.gap)
        ? Math.max(81, 100 - Math.round((evidence.gap - ONE_GAME_WINDOW_MINUTES) / 4))
        : 85;
    }
    const base = PAIRING_WORTH[evidence.strength] ?? 0;
    if (evidence.strength === EVIDENCE.togetherScored || evidence.strength === EVIDENCE.together) {
      return base + nearness(evidence.gap);
    }
    if (evidence.strength === EVIDENCE.scoredApart) {
      return evidence.gap < 1 ? SAME_START_DISPUTE_WORTH : base + nearness(evidence.gap) / 2;
    }
    return base;
  };
  /** The rows a copy is read by: its scored ones, or all of them where none is scored. */
  const readBy = (copy: Copy) => {
    const scored = copy.rows.filter((row) => scoredGame(bucket[row]!));
    return scored.length > 0 ? scored : copy.rows;
  };
  const scoredCopy = (copy: Copy) => copy.rows.some((row) => scoredGame(bucket[row]!));
  /**
   * What two copies say of each other: the best any row of one says of any row of the other — a
   * game listed twice is as near the other club's copy as the nearer of its two rows. A copy is read
   * by its scored rows (`readBy`), so one that contradicts a copy's result never pairs with it
   * through a blank listing beside that result.
   */
  const between = (x: Copy, y: Copy): { evidence: SameGameEvidence; worth: number } | undefined => {
    let best: { evidence: SameGameEvidence; worth: number } | undefined;
    for (const xr of readBy(x)) {
      for (const yr of readBy(y)) {
        const evidence = sameGameEvidence(bucket[xr]!, bucket[yr]!);
        if (!evidence) continue;
        // A dispute far wider than scorekeepers' is one game only where nothing reads better.
        const worth =
          evidence.strength === EVIDENCE.scoredApart &&
          runsApart(bucket[xr]!, bucket[yr]!) > CLOSE_DISPUTE_RUNS
            ? PAIRING_WORTH[EVIDENCE.scoredApart]!
            : worthOfEvidence(evidence);
        if (
          !best ||
          worth > best.worth ||
          (worth === best.worth && evidence.gap < best.evidence.gap)
        ) {
          best = { evidence, worth };
        }
      }
    }
    return best;
  };
  /** Whether a scored copy could be the same game as another: a result that agrees, or a close one. */
  const couldBe = (x: Copy, y: Copy) =>
    readBy(x).some((xr) =>
      readBy(y).some((yr) => {
        const evidence = sameGameEvidence(bucket[xr]!, bucket[yr]!);
        return (
          evidence !== undefined &&
          (evidence.strength !== EVIDENCE.scoredApart ||
            runsApart(bucket[xr]!, bucket[yr]!) <= CLOSE_DISPUTE_RUNS)
        );
      })
    );
  const gapOf = (x: Copy, y: Copy) =>
    Math.min(
      ...readBy(x).flatMap((xr) =>
        readBy(y).map((yr) => minutesApart(bucket[xr]!.startTs, bucket[yr]!.startTs) ?? Infinity)
      )
    );
  const worthOf = (x: Copy, y: Copy): number | undefined => {
    const found = between(x, y);
    if (!found || !recordsAllow(x, y)) return undefined;
    // Another copy off a schedule on record is the folded row coming back only if it agrees within
    // the hour, gives the same result, or starts at the very start, as `mayTakeRow` has it.
    const [xSchedule, ySchedule] = [sourceOfRow(bucket[x.rep]!), sourceOfRow(bucket[y.rep]!)];
    if (
      (x.legacy.has(ySchedule) || y.legacy.has(xSchedule)) &&
      !agreesWithinTheHour(found.evidence) &&
      found.evidence.strength !== EVIDENCE.sameResult &&
      !(x.start !== undefined && x.start === y.start)
    ) {
      return undefined;
    }
    return found.worth;
  };

  /*
   * A result lent to a blank game while a scored game on that schedule, at least as near it and one
   * it could be, is left with no copy of its own: the result counts twice, once as that game's and
   * once lent. A dispute at one start, 4-4 against 5-4, went to an all-day blank on one club's
   * schedule that way, and the one game stood as two. Where the nearer game has a copy of its own —
   * a doubleheader whose clocks sit an hour apart — the result is the blank game's to take.
   */
  const lendsTwice = (
    a: Copy[],
    b: Copy[],
    pairedWith: (number | undefined)[],
    used: number
  ): boolean =>
    a.some((x, i) => {
      const j = pairedWith[i];
      if (j === undefined) return false;
      const y = b[j]!;
      if (scoredCopy(x) === scoredCopy(y)) return false;
      const [scored, blank, blankSide, alone] = scoredCopy(x)
        ? [x, y, b, (k: number) => !((used >> k) & 1)]
        : [y, x, a, (k: number) => pairedWith[k] === undefined];
      const reach = gapOf(blank, scored);
      return blankSide.some(
        (other, k) =>
          other !== blank &&
          alone(k) &&
          scoredCopy(other) &&
          couldBe(other, scored) &&
          gapOf(other, scored) <= reach
      );
    });

  type Plan = { worth: number; pairs: number; spread: number; groups: number[][] };
  let best: Plan | undefined;
  const keyOf = (groups: number[][]) =>
    groups
      .map((group) =>
        group
          .map((row) => bucket[row]!.id)
          .sort()
          .join(",")
      )
      .sort()
      .join("|");
  const consider = (groups: number[][], worth: number, pairs: number, spread: number) => {
    // A tie goes to more pairings, then to the nearer starts, then to the rows' ids.
    const better =
      !best ||
      worth > best.worth ||
      (worth === best.worth &&
        (pairs > best.pairs ||
          (pairs === best.pairs &&
            (spread < best.spread ||
              (spread === best.spread && keyOf(groups) < keyOf(best.groups))))));
    if (!better) return;
    const sorted = groups.map((group) => group.slice().sort((x, y) => x - y));
    sorted.sort((x, y) => x[0]! - y[0]!);
    best = { worth, pairs, spread, groups: sorted };
  };

  for (const left of readings(schedules[0])) {
    for (const right of readings(schedules[1])) {
      const [a, b] = [left.copies, right.copies];
      const listedTwice = (left.twice + right.twice) * LISTED_TWICE_WORTH;
      const pairedWith: (number | undefined)[] = a.map(() => undefined);
      const walk = (
        at: number,
        used: number,
        lastTimed: number,
        worth: number,
        pairs: number,
        spread: number
      ) => {
        if (at === a.length) {
          if (lendsTwice(a, b, pairedWith, used)) return;
          const groups = [
            ...a.map((copy, i) =>
              pairedWith[i] === undefined ? copy.rows : [...copy.rows, ...b[pairedWith[i]!]!.rows]
            ),
            ...b.filter((_, j) => !((used >> j) & 1)).map((copy) => copy.rows),
          ];
          consider(groups, worth + listedTwice, pairs, spread);
          return;
        }
        pairedWith[at] = undefined;
        walk(at + 1, used, lastTimed, worth, pairs, spread);
        const x = a[at]!;
        b.forEach((y, j) => {
          if ((used >> j) & 1) return;
          // Both schedules' timed games in both schedules' order.
          const timed = x.start !== undefined && y.start !== undefined;
          if (timed && j <= lastTimed) return;
          const value = worthOf(x, y);
          if (value === undefined) return;
          const gap = gapOf(x, y);
          pairedWith[at] = j;
          walk(
            at + 1,
            used | (1 << j),
            timed ? j : lastTimed,
            worth + value,
            pairs + 1,
            spread + Math.min(gap, DAY_MINUTES)
          );
          pairedWith[at] = undefined;
        });
      };
      walk(0, 0, -1, 0, 0, 0);
    }
  }
  if (!best) return undefined;
  const plan: Plan = best;

  /*
   * What the day leaves is settled by count (`pairedByCount`), once a copy dated a day off has had
   * its chance (`collapseSameGames`): a game one schedule lists that the other's games do not
   * account for is one of them.
   */
  return {
    groups: plan.groups,
    settle: (groups) =>
      pairedByCount(bucket, groups, (left, right) => recordsAllow(copyOf(left), copyOf(right))),
  };
};

/**
 * A day's games as the links and the plan read them (`groups`, row positions in the day), and the
 * count still to settle what they leave (`settle`, `pairedByCount` with this day's guard on which
 * two games may be joined).
 */
type DayReading = { groups: number[][]; settle: (groups: number[][]) => number[][] };

const sourceOfRow = (row: ScoutGame): string => row.source?.teamId ?? "";

/** How many runs two scored rows of one game are apart, both sides added. */
const runsApart = (row: ScoutGame, other: ScoutGame): number =>
  Math.abs(row.teamAScore! - scoreOf(other, row.teamAId)!) +
  Math.abs(row.teamBScore! - scoreOf(other, row.teamBId)!);

/** A start typed as AM for PM, or PM for AM: the same clock face, twelve hours out. */
const HALF_DAY_MINUTES = 12 * 60;

/**
 * What a day leaves on each of two clubs' schedules, paired off by count: every game the two
 * clubs played that day is on both schedules, so a game one schedule lists that nothing on the
 * other accounts for is one the other lists under a clock or a score that did not read as it. A
 * tournament ran behind and nobody moved the placeholders, a coach's GameChanger is set to another
 * zone, 3:00 was typed for 15:00, two scorekeepers disagree. After the links had spoken, 786 days
 * in the pool of 24 September 2026 still had a game on each of the two schedules that the other did
 * not account for, each of those games counted twice: 660 of those days had one such game a side,
 * and 432 of those had clocks a whole number of hours apart, 199 of them two hours and 58 of them
 * twelve.
 *
 * So as many are paired as the shorter list holds, in both schedules' order where they are timed —
 * a coach lists the games in the order they were played, as `planDay` has it, and a pairing that
 * crossed them for two scores four runs apart made one game of a club's two wins. Among those, the
 * pairing whose copies read most alike (the same result, then a dispute within
 * `CLOSE_DISPUTE_RUNS`, then a start twelve hours out), then the nearer starts, then the rows' ids,
 * so a day reads the same whatever order its rows came in. The order has to come first: with a
 * clock out by more than the time between two games, every pairing is as near as every other. On the days in that pool with more left on
 * one side than the other, that gives a club's 8-3 win at 19:00 to the other club's 6-8 loss at
 * 15:30 rather than its 0-2 loss at 17:00, and a 3-14 loss typed at 04:30 to the other club's 13-3
 * win at 16:30 rather than the 3-1 it also lists at 18:30. A game the links have
 * already paired is never taken apart for it, and neither is a game holding the other club's
 * schedule on record from before rows were kept: that is a copy not here to count, and it keeps a
 * second meeting that day a second game.
 *
 * Two schedules of one club are not two accounts of one game, so a club's two GameChanger teams
 * are left as they are. So is a pair the records forbid (`mayJoin`), and a day with more than
 * `PLAN_MAX_COPIES` left on a side, whose pairings are not all weighed.
 */
const pairedByCount = (
  bucket: ScoutGame[],
  groups: number[][],
  mayJoin: (left: number[], right: number[]) => boolean
): number[][] => {
  const schedules = [...new Set(bucket.map((row) => row.source?.teamId))];
  if (schedules.length !== 2) return groups;
  const [first, second] = schedules.sort();
  if (first === undefined || second === undefined) return groups;
  const clubsOf = (schedule: string) =>
    new Set(bucket.filter((row) => row.source?.teamId === schedule).map((row) => row.teamAId));
  const firstClubs = clubsOf(first);
  if ([...clubsOf(second)].some((club) => firstClubs.has(club))) return groups;

  const accounts = (group: number[], schedule: string) =>
    group.some(
      (row) =>
        bucket[row]!.source?.teamId === schedule || (bucket[row]!.alsoFrom ?? []).includes(schedule)
    );
  const startOf = (group: number[]) => {
    const starts = group
      .map((row) => startMinuteOf(bucket[row]!.startTs))
      .filter((start): start is number => start !== undefined);
    return starts.length > 0 ? Math.min(...starts) : undefined;
  };
  const idOf = (group: number[]) =>
    group
      .map((row) => bucket[row]!.id)
      .sort()
      .join(",");
  const inOrder = (x: number[], y: number[]) => {
    const [a, b] = [startOf(x), startOf(y)];
    if (a !== b) return a === undefined ? 1 : b === undefined ? -1 : a - b;
    const [p, q] = [idOf(x), idOf(y)];
    return p < q ? -1 : p > q ? 1 : 0;
  };
  const left = groups.filter((g) => accounts(g, first) && !accounts(g, second)).sort(inOrder);
  const right = groups.filter((g) => accounts(g, second) && !accounts(g, first)).sort(inOrder);
  if (left.length === 0 || right.length === 0) return groups;
  if (left.length > PLAN_MAX_COPIES || right.length > PLAN_MAX_COPIES) return groups;

  const readBy = (group: number[]) => {
    const scored = group.filter((row) => scoredGame(bucket[row]!));
    return scored.length > 0 ? scored : group;
  };
  /** How alike two games' copies read: 3 the same result, 2 a close dispute, 1 twelve hours out. */
  const likeness = (x: number[], y: number[]) =>
    Math.max(
      0,
      ...readBy(x).flatMap((xr) =>
        readBy(y).map((yr) => {
          const [a, b] = [bucket[xr]!, bucket[yr]!];
          if (sameResultAs(a, b)) return 3;
          if (scoredGame(a) && scoredGame(b) && runsApart(a, b) <= CLOSE_DISPUTE_RUNS) return 2;
          const [p, q] = [startMinuteOf(a.startTs), startMinuteOf(b.startTs)];
          return p !== undefined && q !== undefined && Math.abs(p - q) === HALF_DAY_MINUTES ? 1 : 0;
        })
      )
    );
  const allowed = left.map((x) => right.map((y) => mayJoin(x, y)));
  type Pairing = {
    pairs: [number, number][];
    crossings: number;
    alike: number;
    spread: number;
    key: string;
  };
  const measure = (pairs: [number, number][]): Pairing => {
    let crossings = 0;
    pairs.forEach(([i, j], at) =>
      pairs.slice(at + 1).forEach(([k, l]) => {
        const [a, b, c, d] = [
          startOf(left[i]!),
          startOf(right[j]!),
          startOf(left[k]!),
          startOf(right[l]!),
        ];
        if (a === undefined || b === undefined || c === undefined || d === undefined) return;
        if ((a - c) * (b - d) < 0) crossings += 1;
      })
    );
    return {
      pairs,
      crossings,
      alike: pairs.reduce((sum, [i, j]) => sum + likeness(left[i]!, right[j]!), 0),
      spread: pairs.reduce((sum, [i, j]) => {
        const [a, b] = [startOf(left[i]!), startOf(right[j]!)];
        return (
          sum +
          (a === undefined || b === undefined
            ? DAY_MINUTES
            : Math.min(Math.abs(a - b), DAY_MINUTES))
        );
      }, 0),
      key: pairs
        .map(([i, j]) => idOf([...left[i]!, ...right[j]!]))
        .sort()
        .join("|"),
    };
  };
  let best: Pairing | undefined;
  const walk = (at: number, used: number, pairs: [number, number][]) => {
    if (at === left.length) {
      const found = measure(pairs.slice());
      const better =
        !best ||
        found.pairs.length > best.pairs.length ||
        (found.pairs.length === best.pairs.length &&
          (found.crossings < best.crossings ||
            (found.crossings === best.crossings &&
              (found.alike > best.alike ||
                (found.alike === best.alike &&
                  (found.spread < best.spread ||
                    (found.spread === best.spread && found.key < best.key)))))));
      if (better) best = found;
      return;
    }
    walk(at + 1, used, pairs);
    right.forEach((_, j) => {
      if ((used >> j) & 1 || !allowed[at]![j]) return;
      pairs.push([at, j]);
      walk(at + 1, used | (1 << j), pairs);
      pairs.pop();
    });
  };
  walk(0, 0, []);
  if (!best) return groups;
  const chosen: Pairing = best;
  if (chosen.pairs.length === 0) return groups;
  const taken = new Set(chosen.pairs.flatMap(([i, j]) => [left[i]!, right[j]!]));
  return [
    ...groups.filter((group) => !taken.has(group)),
    ...chosen.pairs.map(([i, j]) => [...left[i]!, ...right[j]!].sort((x, y) => x - y)),
  ].sort((x, y) => x[0]! - y[0]!);
};

/**
 * The rows of one bucket — one pool, one pair of clubs, one day — grouped into games, each group
 * listed in the order the rows were given.
 *
 * A day of one or two schedules is read whole (`planDay`); what follows is how the rest are
 * settled — a day with a row no schedule stands behind, three schedules, or more rows than the plan
 * weighs — one link at a time.
 *
 * Every two rows `sameGameEvidence` links could be one game, and the links are taken strongest
 * first, so each game takes the copy that fits it best rather than the first one found. Where two
 * schedules list the same number of games that day, a link between their games in the same order
 * — first with first — comes before one that crosses, then the nearer start: one coach's clock runs
 * behind the other's all day, so the nearest start pairs game 1 with game 2 as soon as the lag
 * passes half the time between the slots. A game takes at most one row off each schedule: a second
 * row off the same schedule joins only as that schedule listing the game twice, which is what keeps
 * a doubleheader two games when the other club's clock sits between its two slots. And two games
 * that each hold rows off the same two schedules stay two unless those rows share a start: both
 * clubs listing both games at two slots is the doubleheader it looks like, whatever the results.
 *
 * A schedule on record without its row (`alsoFrom` from before rows were kept) is a row folded in
 * that is not here to compare, so it adds another row only where the results agree within the hour
 * — the folded row pulled again, as `mayTakeRow` has it — and only a row standing alone. A
 * different result is its second meeting that day, which is what the record was kept to show.
 *
 * What the links leave is settled by count, as the plan's is (`pairedByCount`). Two results that
 * contradict are a doubleheader only if one schedule lists more games against this club that day
 * than the other accounts for. When all that is left is one game off each of two schedules, it is
 * one game — both scored, two coaches who scored it differently: 1,076 such pairs on a nationwide
 * pull, 654 of them a single run apart.
 */
const sameGameGroups = (bucket: ScoutGame[]): DayReading => {
  const planned = planDay(bucket);
  if (planned) return planned;
  const sourceOf = (row: number) => bucket[row]?.source?.teamId;
  /** The schedules a group accounts for: its own rows', and the ones on record on them. */
  const schedulesOf = (group: number[]) =>
    new Set(
      group.flatMap((row) => {
        const game = bucket[row];
        if (!game) return [];
        return [...(game.source ? [game.source.teamId] : []), ...(game.alsoFrom ?? [])];
      })
    );
  const groupOf = bucket.map((_, row) => row);
  const groups = new Map<number, number[]>(bucket.map((_, row) => [row, [row]]));

  const canJoin = (a: number[], b: number[], evidence: SameGameEvidence): boolean => {
    /*
     * Never a link into a game whose score the other group's contradicts: a copy linked to one row
     * of a game listed twice took the other row's score with it, which it contradicted. The count
     * alone joins two results that differ, as it always has.
     */
    const contradicts = (x: number, y: number) =>
      sourceOf(x) !== sourceOf(y) &&
      scoredGame(bucket[x]!) &&
      scoredGame(bucket[y]!) &&
      sameGameEvidence(bucket[x]!, bucket[y]!) === undefined;
    if (evidence.strength > 0 && a.some((x) => b.some((y) => contradicts(x, y)))) return false;
    const inB = schedulesOf(b);
    const onBothSides: [number[], number[]][] = [];
    for (const schedule of schedulesOf(a)) {
      if (!inB.has(schedule)) continue;
      const hereA = a.filter((row) => sourceOf(row) === schedule);
      const hereB = b.filter((row) => sourceOf(row) === schedule);
      if (hereA.length > 0 && hereB.length > 0) {
        const listedTwice = hereA.every((x) =>
          hereB.every((y) => sameGameEvidence(bucket[x]!, bucket[y]!) !== undefined)
        );
        if (!listedTwice) return false;
        onBothSides.push([hereA, hereB]);
        continue;
      }
      // Both groups already took a row of this schedule, and neither row is here to compare.
      if (hereA.length === 0 && hereB.length === 0) return false;
      const [rows, side, holders] = hereA.length > 0 ? [hereA, a, b] : [hereB, b, a];
      // A row coming back alone, never a group that already stands for another schedule's game.
      if (rows.length !== side.length || schedulesOf(rows).size !== 1) return false;
      const atItsStart = rows.every((row) =>
        holders.some(
          (held) =>
            (bucket[held]?.alsoFrom ?? []).includes(schedule) &&
            sameStart(bucket[row]!.startTs, bucket[held]!.startTs)
        )
      );
      if (!agreesWithinTheHour(evidence) && !atItsStart) return false;
    }
    if (onBothSides.length >= 2) {
      return onBothSides.every(([hereA, hereB]) =>
        hereA.every((x) => hereB.every((y) => sameStart(bucket[x]!.startTs, bucket[y]!.startTs)))
      );
    }
    return true;
  };
  const join = (a: number, b: number) => {
    const into = Math.min(groupOf[a] ?? a, groupOf[b] ?? b);
    const from = Math.max(groupOf[a] ?? a, groupOf[b] ?? b);
    const moving = groups.get(from) ?? [];
    moving.forEach((row) => (groupOf[row] = into));
    groups.set(
      into,
      [...(groups.get(into) ?? []), ...moving].sort((x, y) => x - y)
    );
    groups.delete(from);
  };

  /**
   * The last word on a tie, by the rows themselves rather than where they sit in the list: a row
   * folded into a game on one pass is listed after the games standing on the next, and a tie broken
   * by position chose the other row each time, two copies trading places for ever.
   */
  const byId = (x: number, y: number): number => {
    const left = bucket[x]!.id;
    const right = bucket[y]!.id;
    return left < right ? -1 : left > right ? 1 : 0;
  };
  const linkId = (a: number, b: number): string =>
    [bucket[a]!.id, bucket[b]!.id].sort().join("\u0000");

  /** Each row's place among its own schedule's rows that day, earliest start first. */
  const bySchedule = new Map<string, number[]>();
  bucket.forEach((row, at) => {
    const source = row.source?.teamId;
    if (source === undefined) return;
    const list = bySchedule.get(source);
    if (list) list.push(at);
    else bySchedule.set(source, [at]);
  });
  const placeOf = new Map<number, number>();
  bySchedule.forEach((rows) =>
    rows
      .slice()
      .sort(
        (x, y) =>
          (startMinuteOf(bucket[x]!.startTs) ?? Infinity) -
            (startMinuteOf(bucket[y]!.startTs) ?? Infinity) || byId(x, y)
      )
      .forEach((row, place) => placeOf.set(row, place))
  );
  /** How far two rows' places cross, where their two schedules list the same number of games. */
  const crossing = (a: number, b: number): number => {
    const left = sourceOf(a);
    const right = sourceOf(b);
    if (left === undefined || right === undefined || left === right) return 0;
    if (bySchedule.get(left)?.length !== bySchedule.get(right)?.length) return 0;
    return Math.abs((placeOf.get(a) ?? 0) - (placeOf.get(b) ?? 0));
  };

  const links: { a: number; b: number; evidence: SameGameEvidence; crossing: number }[] = [];
  bucket.forEach((row, b) => {
    for (let a = 0; a < b; a += 1) {
      const other = bucket[a];
      const evidence = other && sameGameEvidence(row, other);
      if (evidence) links.push({ a, b, evidence, crossing: crossing(a, b) });
    }
  });
  links.sort((x, y) => {
    // Gaps compared rather than subtracted: two links with no start on a side are both Infinity
    // apart, and Infinity - Infinity is NaN, which a sort reads as neither order.
    const gap = x.evidence.gap === y.evidence.gap ? 0 : x.evidence.gap < y.evidence.gap ? -1 : 1;
    const ordered = y.evidence.strength - x.evidence.strength || x.crossing - y.crossing || gap;
    if (ordered !== 0) return ordered;
    const left = linkId(x.a, x.b);
    const right = linkId(y.a, y.b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  links.forEach(({ a, b, evidence }) => {
    const left = groupOf[a] ?? a;
    const right = groupOf[b] ?? b;
    if (left === right) return;
    if (canJoin(groups.get(left) ?? [], groups.get(right) ?? [], evidence)) join(a, b);
  });

  // A count is no evidence about the rows, so it clears the same bar a weak link does.
  const byCount: SameGameEvidence = { strength: 0, gap: Infinity };
  return {
    groups: [...groups.values()],
    settle: (left) => pairedByCount(bucket, left, (a, b) => canJoin(a, b, byCount)),
  };
};

/**
 * A standing game as the tidy regroups it: the rows folded into it taken off (they are put back
 * beside it as rows of their own), the schedules still on record without a row kept, and a score
 * borrowed from side B's schedule taken off with side B's own score, since both go with that row —
 * as a score given by another listing on side A's schedule goes with that listing.
 *
 * A claim settled on the club it faces (`isSettledClaim`) stays with the game rather than being
 * put back beside it, as every claim does, and its schedule stays on record: it is that club's own
 * row of the game. Taken off the record, the game read as holding no row of that club, and the
 * regroup gave it the club's other game against the same club that day, a 7-3 lost into a 2-4.
 */
const bareRow = (game: ScoutGame): ScoutGame => {
  // The namesake join's claim too (`isJoinedClaim`): read as no row of that club's, the game took
  // the club's other game against the same club that day, as a settled claim once did.
  const named = new Set(
    (game.alsoRows ?? [])
      .filter((record) => !isHeldAsOwn(game, record))
      .map((record) => record.teamId)
  );
  const unnamed = (game.alsoFrom ?? []).filter((source) => !named.has(source));
  const {
    alsoRows: _rows,
    alsoFrom: _from,
    reportedByB: _reported,
    scoreFromB,
    scoreFromTwin,
    teamAScore,
    teamBScore,
    ...rest
  } = game;
  return {
    ...rest,
    ...(scoreFromB || scoreFromTwin || teamAScore === undefined || teamBScore === undefined
      ? {}
      : { teamAScore, teamBScore }),
    ...(unnamed.length > 0 ? { alsoFrom: unnamed } : {}),
  };
};

/** What the tidy compares to tell a regrouped game from the one it had. */
const foldedFields = (game: ScoutGame): string =>
  JSON.stringify([
    game.teamAScore,
    game.teamBScore,
    game.scoreFromB ?? false,
    game.scoreFromTwin ?? false,
    game.reportedByB ?? null,
    game.startTs ?? null,
    game.note ?? null,
    game.alsoFrom ?? [],
    game.alsoRows ?? [],
  ]);

/**
 * The page a row stood back up is filed under: its own club's, by the level it played at, where
 * that is not the holder's. A cross-age game is filed by each club under its own page, and a row
 * stood up under the other club's page was one a refresh of its own page could not find by id,
 * so it filed the row a second time.
 */
const ownPageOf = (ageGroups: AgeGroup[], index: GroupIndex): ((row: ScoutGame) => ScoutGame) => {
  const pageOf = new Map<string, string>();
  ageGroups.forEach((group) => {
    const year = index.year(group.id);
    const level = index.level(group.id);
    const key = `${year}|${level}`;
    if (year !== undefined && level !== undefined && !pageOf.has(key)) pageOf.set(key, group.id);
  });
  return (row) => {
    const level = row.ageLevelA;
    if (level === undefined || index.level(row.ageGroupId) === level) return row;
    const page = pageOf.get(`${index.year(row.ageGroupId)}|${level}`);
    return page === undefined ? row : { ...row, ageGroupId: page };
  };
};

/**
 * Takes away each game whose own row its schedule no longer lists (`ScoutGame.withdrawn`) and
 * stands up every row folded into it as a game of its own, under its own club's page: the other
 * club's copy of the game, or a second listing on the club's own schedule. The regroup then places
 * each with the rest of its day (`collapseSameGames`) — beside the club's own entry of the game
 * again, where it deleted the first and entered it anew. `withdrawn` counts the games taken away.
 */
export const standUpWithdrawn = (
  games: ScoutGame[],
  ageGroups: AgeGroup[]
): { games: ScoutGame[]; withdrawn: number } => {
  if (!games.some((game) => game.withdrawn)) return { games, withdrawn: 0 };
  const ownPage = ownPageOf(ageGroups, indexGroups(ageGroups));
  let withdrawn = 0;
  const kept = games.flatMap((game) => {
    if (!game.withdrawn) return [game];
    withdrawn += 1;
    // What the user said of the game goes with each row that stands in its place; a claimed row
    // goes back against the team its own schedule named, not the club whose copy has gone.
    return (game.alsoRows ?? []).map((record) => {
      const row = ownPage(filedRowOf(game, record));
      return {
        ...row,
        ...(game.excluded ? { excluded: true } : {}),
        ...(game.event ? { event: game.event } : {}),
      };
    });
  });
  return { games: kept, withdrawn };
};

const DAY_MS = DAY_MINUTES * 60_000;

/**
 * How strongly two rows of a game between the same two clubs, dated a day apart, read as one game:
 * 2 for the same result; 1 for the same instant, or the same clock a day off where the results do
 * not say two games; 0 for neither. What the collapse joins across a night (`dayApartPairs`), and
 * so all that the claim step and a pull's mark wait on a day off (`couldStillBeCopy`).
 */
export const dayApartStrength = (x: ScoutGame, y: ScoutGame): 0 | 1 | 2 => {
  if (sameResultAs(x, y)) return 2;
  const [p, q] = [startMinuteOf(x.startTs), startMinuteOf(y.startTs)];
  if (p === undefined || q === undefined) return 0;
  const gap = Math.abs(q - p);
  // The same instant dated two ways is one game whatever it says: a zone read differently.
  if (gap === 0) return 1;
  // The same start a day off, where the results do not say two games: one missing, or close.
  const unsaid = !scoredGame(x) || !scoredGame(y) || runsApart(x, y) <= CLOSE_DISPUTE_RUNS;
  return gap === DAY_MINUTES && unsaid ? 1 : 0;
};

/**
 * One club's copy of a game dated a day off the other club's: the games to join across two days
 * that follow each other, each a game one club's schedule lists that nothing of the other club's
 * accounts for on either day.
 *
 * Once each day was read whole, 466 pairs of days in the pool of 24 September 2026 still had a game
 * one club listed only on the first day and the other only on the second, each counted as a game
 * of its own. In 432 of them each club listed that one game. 212 of those gave the same result on
 * both schedules, 142 of them at the same clock time a day apart: a date typed a day off, or a game
 * moved to the next day on one schedule only. Those are joined — the same result, or the very same
 * start a day off with a result missing on one side or two within `CLOSE_DISPUTE_RUNS` — where
 * nothing else from either club those two days could be the game: 284 copies. The rest are left
 * as two: a result that merely comes close, or none at all, hours apart across midnight, is not
 * enough to say, and neither is a start a day off whose two results are further apart than
 * scorekeepers are — fifteen were, five of them naming different winners.
 */
const dayApartPairs = (
  early: ScoutGame[][],
  late: ScoutGame[][],
  /**
   * Only the same result, whatever else either club lists those days: the pass that runs before
   * each day's count (`collapseSameGames`), where the count would otherwise give the copy to a
   * blank game of its own day and leave its result to count again on the day before.
   */
  sameResultOnly = false
): [ScoutGame[], ScoutGame[]][] => {
  const sample = early[0]?.[0] ?? late[0]?.[0];
  if (!sample || sample.teamAId === sample.teamBId) return [];
  /** A game only this club's schedule accounts for, with no schedule on record not here to count. */
  const alone = (group: ScoutGame[], club: string) =>
    group.every((row) => row.teamAId === club && (row.alsoFrom?.length ?? 0) === 0);
  const readBy = (group: ScoutGame[]) => {
    const scored = group.filter(scoredGame);
    return scored.length > 0 ? scored : group;
  };
  /**
   * 2 for the same result; 1 for the same instant, or the same clock a day off where the results
   * do not say two games; and how far that is from either.
   */
  const evidenceOf = (x: ScoutGame[], y: ScoutGame[]) => {
    let best: { strength: number; offset: number } | undefined;
    readBy(x).forEach((xr) =>
      readBy(y).forEach((yr) => {
        const strength = dayApartStrength(xr, yr);
        if (strength === 0) return;
        const [p, q] = [startMinuteOf(xr.startTs), startMinuteOf(yr.startTs)];
        const gap = p !== undefined && q !== undefined ? Math.abs(q - p) : undefined;
        const offset =
          gap === undefined ? DAY_MINUTES : gap === 0 ? 0 : Math.abs(gap - DAY_MINUTES);
        if (
          !best ||
          strength > best.strength ||
          (strength === best.strength && offset < best.offset)
        ) {
          best = { strength, offset };
        }
      })
    );
    return best;
  };
  const idsOf = (group: ScoutGame[]) =>
    group
      .map((row) => row.id)
      .sort()
      .join(",");
  const pairs: [ScoutGame[], ScoutGame[]][] = [];
  for (const [a, b] of [
    [sample.teamAId, sample.teamBId],
    [sample.teamBId, sample.teamAId],
  ] as const) {
    const firsts = early.filter((group) => alone(group, a));
    const seconds = late.filter((group) => alone(group, b));
    if (firsts.length === 0 || seconds.length === 0) continue;
    /*
     * A copy with a partner on its own day is that day's count's to settle. The same result is
     * taken across the night first unless both of the two have one with nothing in it — a 10-0
     * each day, each club listing both days and scoring one, is the doubleheader it looks like,
     * and joining them lost a win — while a partner the count would make a dispute of, two scores
     * that differ, is no reason to leave the same result a day away.
     */
    const partnered = (days: ScoutGame[][], club: string, blankOnly: boolean) =>
      days.some((group) => alone(group, club) && (!blankOnly || !group.some(scoredGame)));
    if (
      sameResultOnly
        ? partnered(early, b, true) && partnered(late, a, true)
        : partnered(early, b, false) || partnered(late, a, false)
    ) {
      continue;
    }
    const found = firsts.flatMap((x) =>
      seconds.flatMap((y) => {
        const evidence = evidenceOf(x, y);
        return evidence && (!sameResultOnly || evidence.strength === 2)
          ? [{ x, y, ...evidence, key: `${idsOf(x)}|${idsOf(y)}` }]
          : [];
      })
    );
    found.sort(
      (p, q) =>
        q.strength - p.strength ||
        p.offset - q.offset ||
        (p.key < q.key ? -1 : p.key > q.key ? 1 : 0)
    );
    const used = new Set<ScoutGame[]>();
    found.forEach(({ x, y }) => {
      if (used.has(x) || used.has(y)) return;
      used.add(x);
      used.add(y);
      pairs.push([x, y]);
    });
  }
  return pairs;
};

/**
 * Folds together rows that describe one game, and takes apart a fold the schedules no longer bear
 * out.
 *
 * The same judgement the import makes of each row as it arrives (`sameGameEvidence`), made again
 * over everything the pool knows of each day: the games standing, and every row folded into them,
 * stood back up from its record (`rowOfRecord`). Grouping them all afresh (`sameGameGroups`) folds
 * what now reads as one game and takes back out what no longer does — a start moved off a
 * placeholder slot, a score posted that says a copy belongs to the other game of a doubleheader, a
 * schedule that now lists as two what it once listed at one slot. A folded row that fits no game
 * stands up as a game of its own under its own id, which its schedule's next pull then finds.
 *
 * Applying it on arrival is not enough, either. The two teams do not stay the two teams: when two
 * entries are folded into one club — a squad's Fall and Spring ids proving to be one squad, or the
 * user's own "same team as" — each id filed its own row for the game, and those rows only *become*
 * the same game once the pair matches (Yeager Davis held three GameChanger ids and showed its 8-2
 * loss twice). And the import sees one row at a time.
 *
 * The earliest standing row of each game is kept, so ids and side order stay put. `teamId` narrows
 * the pass to the rows one team is on, which is all a single fold can have changed. `collapsed`
 * counts the rows folded away; `regrouped` the games whose folded rows changed without one going —
 * a row moved to another game, a borrowed score or report taken back — and the rows stood back up.
 */
export const collapseSameGames = (
  games: ScoutGame[],
  ageGroups: AgeGroup[],
  teamId?: string
): { games: ScoutGame[]; collapsed: number; regrouped: number } => {
  const index = indexGroups(ageGroups);
  const inScope = (game: ScoutGame) =>
    teamId === undefined || game.teamAId === teamId || game.teamBId === teamId;
  const pairOf = (row: ScoutGame) => `${poolKeyFor(row.ageGroupId, index)}|${pairKeyOf(row)}`;
  // A lone game is looked at again only if something on it came from another row.
  const folded = (game: ScoutGame) =>
    (game.alsoRows?.length ?? 0) > 0 ||
    game.reportedByB !== undefined ||
    game.scoreFromB ||
    game.scoreFromTwin;

  /*
   * Every row the pool knows of, each on its own day: the games standing, and the rows folded into
   * them stood back up from their records, on the day their own schedule filed them
   * (`FoldedRow.date`), not always the game's. A day is its pool, its pair and its date; a pair's
   * days are kept beside it — most pairs meet on one day only, and hold that day's key alone.
   */
  type Day = { date: string; rows: ScoutGame[] };
  const pairs = new Map<string, Day | Map<string, ScoutGame[]>>();
  const rowsOn = (pair: string, date: string): ScoutGame[] => {
    const found = pairs.get(pair);
    if (found === undefined) {
      const rows: ScoutGame[] = [];
      pairs.set(pair, { date, rows });
      return rows;
    }
    if (!(found instanceof Map)) {
      if (found.date === date) return found.rows;
      const rows: ScoutGame[] = [];
      pairs.set(
        pair,
        new Map([
          [found.date, found.rows],
          [date, rows],
        ])
      );
      return rows;
    }
    const rows = found.get(date);
    if (rows) return rows;
    const made: ScoutGame[] = [];
    found.set(date, made);
    return made;
  };
  /*
   * The game each standing row stands for: the game itself, where nothing is folded into it — most
   * of the pool, which is its own bare row — or the game a bare row was made from. A row stood up
   * from a record stands for none.
   */
  const bareOf = new Map<ScoutGame, ScoutGame>();
  const fromRecord = new Set<ScoutGame>();
  const standingFor = (row: ScoutGame): ScoutGame | undefined =>
    fromRecord.has(row) ? undefined : (bareOf.get(row) ?? row);
  /** The days a game with something folded into it stands on. */
  const foldedDays = new Set<ScoutGame[]>();
  games.forEach((game) => {
    if (!inScope(game)) return;
    const rows = rowsOn(pairOf(game), game.date ?? "");
    if (!folded(game)) {
      rows.push(game);
      return;
    }
    const row = bareRow(game);
    bareOf.set(row, game);
    rows.push(row);
    foldedDays.add(rows);
  });
  const known = new Map<ScoutGame[], Set<string>>();
  /*
   * The claimed rows among them (`FoldedRow.filedAgainst`), by the row of the game holding each and
   * by the claimed row's id. A claim is not regrouped: it stays with the game that holds it, and
   * goes wherever that game's own row goes. Where it belongs is `claimFiledRows`'s to say, which
   * alone knows the team the row was filed against; read here as one more row against the club
   * that claimed it, a claim between two of that club's copies an hour either side was taken by
   * the one the claim step had refused, five runs off, and the two steps passed it back and forth
   * until the tidy stopped.
   */
  const pinned = new Map<ScoutGame, ScoutGame[]>();
  const claimOf = new Map<string, FoldedRow>();
  const standingRowOf = new Map<ScoutGame, ScoutGame>();
  bareOf.forEach((game, row) => standingRowOf.set(game, row));
  /** The rows already on a pair's day, without making the day where there are none. */
  const rowsIfAny = (pair: string, date: string): ScoutGame[] | undefined => {
    const found = pairs.get(pair);
    if (found === undefined) return undefined;
    if (found instanceof Map) return found.get(date);
    return found.date === date ? found.rows : undefined;
  };
  const idsOf = (rows: ScoutGame[]): Set<string> => {
    let ids = known.get(rows);
    if (!ids) {
      ids = new Set(rows.map((entry) => entry.id));
      known.set(rows, ids);
    }
    return ids;
  };
  games.forEach((game) => {
    if (!inScope(game) || !game.alsoRows?.length) return;
    game.alsoRows.forEach((record) => {
      const row = rowOfRecord(game, record);
      if (record.filedAgainst !== undefined) {
        // A claimed row standing in the pool as well is the row, and the claim of it goes.
        const day = rowsIfAny(pairOf(game), row.date ?? "");
        if (claimOf.has(row.id) || (day && idsOf(day).has(row.id))) return;
        claimOf.set(row.id, record);
        const holder = standingRowOf.get(game)!;
        const list = pinned.get(holder);
        if (list) list.push(row);
        else pinned.set(holder, [row]);
        return;
      }
      const rows = rowsOn(pairOf(game), row.date ?? "");
      const ids = idsOf(rows);
      if (ids.has(row.id) || claimOf.has(row.id)) return;
      ids.add(row.id);
      fromRecord.add(row);
      rows.push(row);
    });
  });
  /** `game` with every claimed row it holds still carrying its claim. */
  const withClaims = (game: ScoutGame): ScoutGame =>
    claimOf.size === 0 ||
    !game.alsoRows?.some(
      (record) =>
        record.filedAgainst === undefined && claimOf.has(gcRowId(record.teamId, record.gameId))
    )
      ? game
      : {
          ...game,
          alsoRows: game.alsoRows.map((record) =>
            withClaimOf(record, claimOf.get(gcRowId(record.teamId, record.gameId)))
          ),
        };

  /**
   * Each day read by the links and the plan (`sameGameGroups`), its games held as the rows'
   * positions in the day; a day of one game with nothing folded into it is left as it is.
   */
  type Reading = {
    rows: ScoutGame[];
    groups: number[][];
    settle?: (groups: number[][]) => number[][];
  };
  const readings = new Map<ScoutGame[], Reading>();
  const untouched = new Set<number[]>();
  /** A lone day's reading, made only when a day beside it asks. */
  const readingOf = (rows: ScoutGame[]): Reading => {
    const found = readings.get(rows);
    if (found) return found;
    const group = [0];
    untouched.add(group);
    const made: Reading = { rows, groups: [group] };
    readings.set(rows, made);
    return made;
  };
  const read = (rows: ScoutGame[]) => {
    if (rows.length === 1 && !foldedDays.has(rows) && !fromRecord.has(rows[0]!)) return;
    readings.set(rows, { rows, ...sameGameGroups(rows) });
  };
  /*
   * Then each pair's days side by side, for a copy one club dated a day off the other's
   * (`dayApartPairs`): the same result first, before either day's count can give that copy to a
   * blank game of its own day and leave the result on the day before to count again — a 9-10 loss
   * one club listed on a Saturday, and a blank placeholder on the Sunday that took the other club's
   * Sunday copy of that loss, was that. Then each day's count, and after it the same start a day
   * off, which is weaker evidence than a count on the day itself.
   */
  const pairDays: { rows: ScoutGame[]; day: number }[][] = [];
  pairs.forEach((found) => {
    if (!(found instanceof Map)) {
      read(found.rows);
      return;
    }
    found.forEach(read);
    pairDays.push(
      [...found]
        .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
        // A day that is not an ISO day follows nothing.
        .map(([date, rows]) => ({ rows, day: Date.parse(`${date}T00:00:00Z`) / DAY_MS }))
    );
  });
  const acrossDays: ScoutGame[][] = [];
  const rowsOf = (reading: Reading, group: number[]) => group.map((row) => reading.rows[row]!);
  const joinAcrossDays = (sameResultOnly: boolean) =>
    pairDays.forEach((list) =>
      list.forEach((day, at) => {
        const next = list[at + 1];
        if (!next || next.day !== day.day + 1) return;
        // Two lone games off one club's schedule, or a day with no result for the same result,
        // can join nothing: most days side by side are one of the two.
        const loneClub = (rows: ScoutGame[]) =>
          rows.length === 1 && !readings.has(rows) ? rows[0]!.teamAId : undefined;
        const club = loneClub(day.rows);
        if (club !== undefined && club === loneClub(next.rows)) return;
        if (sameResultOnly && !(day.rows.some(scoredGame) && next.rows.some(scoredGame))) return;
        const [early, late] = [readingOf(day.rows), readingOf(next.rows)];
        const earlyRows = early.groups.map((group) => rowsOf(early, group));
        const lateRows = late.groups.map((group) => rowsOf(late, group));
        const joins = dayApartPairs(earlyRows, lateRows, sameResultOnly).map(
          ([x, y]) =>
            [early.groups[earlyRows.indexOf(x)]!, late.groups[lateRows.indexOf(y)]!, x, y] as const
        );
        joins.forEach(([x, y, xRows, yRows]) => {
          early.groups = early.groups.filter((group) => group !== x);
          late.groups = late.groups.filter((group) => group !== y);
          acrossDays.push([...xRows, ...yRows]);
        });
      })
    );
  joinAcrossDays(true);
  readings.forEach((reading) => {
    if (reading.settle) reading.groups = reading.settle(reading.groups);
  });
  joinAcrossDays(false);

  const replaced = new Map<string, ScoutGame>();
  const dropped = new Set<string>();
  const stoodUp: ScoutGame[] = [];
  let regrouped = 0;
  const ownPage = ownPageOf(ageGroups, index);
  const settled = (group: ScoutGame[]) => {
    // The game a standing row holds keeps it, so ids and side order stay put.
    const at = Math.max(
      0,
      group.findIndex((row) => standingFor(row) !== undefined)
    );
    const [first, ...rest] = [group[at]!, ...group.slice(0, at), ...group.slice(at + 1)];
    // The claims each game in the group held go with it, after the rows the regroup placed.
    const claimed = group.flatMap((row) => pinned.get(row) ?? []);
    const kept = withClaims(claimed.reduce(foldedInto, rest.reduce(foldedInto, first)));
    const foldedAway = rest.filter((row) => standingFor(row) !== undefined);
    foldedAway.forEach((row) => dropped.add(row.id));
    const before = standingFor(first);
    if (!before) {
      stoodUp.push(ownPage(kept));
      regrouped += 1;
      return;
    }
    if (foldedFields(kept) === foldedFields(before)) return;
    replaced.set(before.id, kept);
    if (foldedAway.length === 0) regrouped += 1;
  };
  readings.forEach((reading) =>
    reading.groups.forEach((group) => {
      if (!untouched.has(group)) settled(rowsOf(reading, group));
    })
  );
  acrossDays.forEach(settled);

  if (dropped.size === 0 && replaced.size === 0 && stoodUp.length === 0) {
    return { games, collapsed: 0, regrouped: 0 };
  }
  return {
    games: [
      ...games.flatMap((game) => (dropped.has(game.id) ? [] : [replaced.get(game.id) ?? game])),
      ...stoodUp,
    ],
    collapsed: dropped.size,
    regrouped,
  };
};

/**
 * The teams with a counted game anywhere in this group's pool — the roster the pool is rated
 * over, which is wider than `teamsInAgeGroup`: a 10U that only ever played down against 9Us is
 * rated alongside them even though no game is filed under its own page.
 */
export const teamsInRankingPool = (
  ageGroupId: string,
  teams: ScoutTeam[],
  games: ScoutGame[],
  ageGroups: AgeGroup[]
): ScoutTeam[] => {
  const pool = new Set(rankingPoolGroupIds(ageGroupId, ageGroups));
  const active = new Set<string>();
  games.forEach((game) => {
    if (!pool.has(game.ageGroupId) || !countsTowardRating(game)) return;
    active.add(game.teamAId);
    active.add(game.teamBId);
  });
  return teams.filter((team) => active.has(team.id));
};

/**
 * One team's record over every counted game in the pool, cross-age games included — the number the
 * detail panel shows, and the one the ranking row shows, so the two agree.
 *
 * Agreeing is the whole job, and it takes the same window the fit takes. `scoutRatingGames` keeps
 * out a game dated outside the squad year — last year's squad's results, still filed under this
 * year's id — and, with a half named, the other half's as well. This counted both, so the panel
 * read one record beside a row reading another: on a four-game fixture the board said 2-0 for the
 * autumn while the panel under it said 3-1, and even with no half selected the stray year made it
 * 2-1 against 3-1.
 *
 * `outsideWindow` is what the window left out, so the panel can say where the missing games went
 * rather than quietly showing a smaller number than the list beneath it.
 */
export const teamRecordInPool = (
  teamId: string,
  ageGroupId: string,
  games: ScoutGame[],
  ageGroups: AgeGroup[],
  /** One half of the year, or the whole of it when left out — as `buildTeamRankings` takes it. */
  segment?: SeasonSegment
): {
  wins: number;
  losses: number;
  ties: number;
  games: number;
  crossAgeGames: number;
  outsideWindow: number;
} => {
  const index = indexGroups(ageGroups);
  const pool = new Set(rankingPoolGroupIds(ageGroupId, ageGroups));
  const mine = games.filter(
    (game) =>
      pool.has(game.ageGroupId) &&
      countsTowardRating(game) &&
      (game.teamAId === teamId || game.teamBId === teamId)
  );
  const counted = mine.filter((game) => inSegment(game.date, index.year(game.ageGroupId), segment));
  const { wins, losses, ties } = recordsFor(counted).get(teamId) ?? NO_RECORD;
  const crossAgeGames = counted.filter(
    (game) => ageGapOf(sideLevelsWith(game, index)) !== 0
  ).length;
  return {
    wins,
    losses,
    ties,
    games: counted.length,
    crossAgeGames,
    outsideWindow: mine.length - counted.length,
  };
};

/** Whether a game is inside the window `teamRecordInPool` counts, for a list that shows both. */
export const countedInWindow = (
  game: ScoutGame,
  ageGroups: AgeGroup[],
  segment?: SeasonSegment
): boolean =>
  countsTowardRating(game) &&
  inSegment(game.date, indexGroups(ageGroups).year(game.ageGroupId), segment);

/**
 * The connected pieces of a schedule: which clubs can be compared to which at all.
 *
 * A rating is a claim about a margin against the pool's average, and the ridge holds every
 * *connected* piece of the schedule independently to the average of its clubs' starting levels
 * (`scheduleCommunities.ts`), which for a piece off the largest is the level measured for leagues
 * that play nobody else, not for this one. That is the best the fit can do, and it has a
 * consequence nobody reads off the table: two clubs joined by no chain of opponents are measured
 * against two different levels, one of them a guess, so the difference between their ratings is
 * not a measured prediction about anything.
 *
 * On the real pool this is not an edge case. 9U 2027's autumn holds 15,629 clubs in 2,107 pieces,
 * the largest with 28.4% of them, and on the board with the cap at 8, 39 of the national top 100
 * sat outside it — one of them off an island of twelve clubs. And it is a different problem from a
 * thin record: `The Chill Dogs 17-5` was seventh in the nation on 22 games off an island of 21,
 * which no amount of evidence discounting touches, because the games are real and the rating is
 * well determined. It is well determined *relative to twenty other clubs*.
 *
 * Returned as a lookup rather than a list of sets, because every caller wants "which piece is this
 * club in, and how big is it".
 */
export const scheduleComponents = (
  ids: string[],
  pairs: Array<[string, string]>
): { pieceOf: (id: string) => string; sizeOf: (id: string) => number; largest: string | null } => {
  const parent = new Map(ids.map((id) => [id, id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    // Flattened on the way back, so a long chain is walked once rather than once per lookup.
    let walk = id;
    while (parent.get(walk) !== walk) {
      const next = parent.get(walk)!;
      parent.set(walk, root);
      walk = next;
    }
    return root;
  };
  pairs.forEach(([a, b]) => {
    if (!parent.has(a) || !parent.has(b)) return;
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootA, rootB);
  });

  const sizes = new Map<string, number>();
  const least = new Map<string, string>();
  ids.forEach((id) => {
    const root = find(id);
    sizes.set(root, (sizes.get(root) ?? 0) + 1);
    const low = least.get(root);
    if (low === undefined || id < low) least.set(root, id);
  });
  let largest: string | null = null;
  let biggest = 0;
  let largestLeast = "";
  sizes.forEach((size, root) => {
    /*
     * Ties broken by each piece's smallest member, not by its root: which club ends up a root
     * follows the order the games came in and which side each names first. The largest piece is
     * the one split into leagues (`scheduleCommunities.ts`) while any other is kept whole, so a
     * tie broken by root moved ratings with that order: of two pieces of eight clubs, each two
     * leagues of four joined by a game, 19 of 40 shuffles of the same games split the other one,
     * and started its clubs at −1.45 rather than −1.6.
     */
    const low = least.get(root) ?? root;
    if (size > biggest || (size === biggest && largest !== null && low < largestLeast)) {
      biggest = size;
      largest = root;
      largestLeast = low;
    }
  });
  return {
    pieceOf: find,
    sizeOf: (id) => (parent.has(id) ? (sizes.get(find(id)) ?? 0) : 0),
    largest,
  };
};

/**
 * What a row says of where its club's rating started (`scheduleCommunities.ts`): the level its
 * virtual games were played at, which a device needs to rebuild the fit's rating from the club's
 * games (`gameBreakdown`), and its league's games outside itself, which the panel says it in.
 * Nothing for a club no rated game names, which starts at average.
 */
const startOf = (
  communities: ScheduleCommunities,
  teamId: string
): Pick<ScoutRankingRow, "levelPrior" | "outsideGames"> => {
  const outsideGames = outsideGamesOf(communities, teamId);
  return outsideGames === undefined
    ? {}
    : { levelPrior: startingLevel(outsideGames), outsideGames };
};

/**
 * Sort by rating, every club whose web of games reaches the line first (`opponentWeb.ts`, the
 * owner's rule of 26 October 2026), number the ranks, and number strength of schedule among teams
 * that played. Rows the table's own order ties (rating, margin and name alike) stay as they came,
 * which is by id: both callers hand the rows over in the fit's order (`fitOrder.ts`).
 */
const rankRows = (rows: ScoutRankingRow[], web: OpponentWeb): ScoutRankingRow[] => {
  const short = new Set(
    rows.filter((row) => !web.reachesLine(row.teamId)).map((row) => row.teamId)
  );
  rows.sort((a, b) => Number(short.has(a.teamId)) - Number(short.has(b.teamId)) || byRating(a, b));
  rows.forEach((row, index) => {
    row.rank = index + 1;
    if (short.has(row.teamId)) row.listedLast = true;
    else delete row.listedLast;
  });

  const sosOrder = rows
    .filter((row) => row.games > 0)
    .slice()
    .sort(bySchedule);
  const sosRankById = new Map(sosOrder.map((row, index) => [row.teamId, index + 1]));
  rows.forEach((row) => {
    row.sosRank = sosRankById.get(row.teamId) ?? 0;
  });

  return rows;
};

/**
 * Ranks the given teams using only *completed* games. Scheduled/unplayed games are ignored here
 * entirely; they exist only so a future opponent can be logged ahead of time. Every team is rated
 * by this exact same formula — which team is "ours" plays no part in the computation; `myTeamId`
 * (falling back to the legacy `ScoutTeam.isMine`) only sets a display flag.
 *
 * Without `ageGroups`, this is the one-group ranking it has always been: games tagged with
 * `ageGroupId` (defensive filter — callers should already be passing an age-group-scoped game
 * list), one row per team passed. With `ageGroups`, the group's whole season-year pool is rated
 * together — see `rankingPoolGroupIds` — with each game's age gap passed to the model, and the
 * rows are the teams at home on this page: those whose home level is this group's level, plus
 * those of unknown level with a counted game filed here. A team that only played *up* onto this
 * page is rated (it is a node in the same regression) but listed on its own page. Records count
 * every counted game in the pool, so a 9U's win over a 10U is a win. A group below
 * `MIN_RANKED_AGE_LEVEL` has no table at all.
 *
 * With a `segment`, the fit is over that half of the year alone and the records, cross-age counts
 * and strength of schedule are that half's too. Fitted, not filtered: a Fall table built from a
 * whole-year fit would have read the spring before saying who was best in the autumn. Which page a
 * club is listed on does not change between halves — its age level is a fact about the club for the
 * season — so the same club is on the same board in both.
 */
/**
 * The recency weights for these games, in the order given, or `null` to fit them unchanged.
 *
 * An old result is evidence about a squad that no longer quite exists — eleven months of growth
 * and several players later — so it is counted less rather than counted the same. `null` comes
 * back when the active scheme has no opinion or the pool holds no date it can read, and the fit is
 * then handed exactly what it was handed before weighting existed.
 *
 * It changes the fit and nothing else: games played, record and strength of schedule are
 * descriptions of a season rather than beliefs about a team, and a side played twelve games
 * whatever the fit leans on.
 */
const recencyWeightsFor = (games: readonly ScoutGame[]): number[] | null =>
  weightsForGames(
    games.map((game) => ({ date: game.date, home: game.teamAId, away: game.teamBId }))
  );

export const buildTeamRankings = (
  ageGroupId: string,
  given: ScoutTeam[],
  games: ScoutGame[],
  myTeamId?: string,
  ageGroups?: AgeGroup[],
  /**
   * One half of the baseball year — "fall" or "spring" — or the whole of it when left out.
   *
   * Only the pooled path honours it, because a half needs a year to be a half of and the one-group
   * path has none. The app always passes `ageGroups`, so this is a limit on the legacy call rather
   * than on a board anybody sees.
   */
  segment?: SeasonSegment
): ScoutRankingRow[] => {
  if (ageGroups) {
    return buildPooledTeamRankings(ageGroupId, given, games, myTeamId, ageGroups, segment);
  }

  // The clubs and the games in the fit's own order, as a year's fit reads its own (`fitOrder.ts`).
  const teams = clubsInFitOrder(given);
  const teamIds = teams.map((team) => team.id);
  const playedGames = gamesInFitOrder(
    games
      .filter((game) => game.ageGroupId === ageGroupId && countsTowardRating(game))
      .map((game) => ({ game, ageGap: 0 })),
    teamIds
  ).map(({ game }) => game);
  const weights = recencyWeightsFor(playedGames);
  const pairs = playedGames.map((game) => [game.teamAId, game.teamBId] as [string, string]);
  // Before the fit, which starts each club at its league's level: the year fit's rule, read off
  // the same games, so a one-group table and a page cut from a year fit agree on the same pool.
  const pieces = scheduleComponents(teamIds, pairs);
  const communities = scheduleCommunities(teamIds, pairs, pieces);
  const adjusted = buildOpponentAdjustedRatings(
    teamIds,
    playedGames.map((game, at) => ({
      home: game.teamAId,
      away: game.teamBId,
      homeMargin: ratedMargin(game)!,
      // Team A is simply the side entered first, not the home team.
      neutral: true,
      ...(weights ? { weight: weights[at] ?? 1 } : {}),
    })),
    { cap: RATING_CAP, shrinkage: SCOUT_SHRINKAGE, priorCentre: startingLevels(communities) }
  );

  const records = recordsFor(playedGames);
  const isClub = (team: ScoutTeam) => !team.placeholder && !team.nameOnly;
  const effective = effectiveGames(
    adjusted,
    playedGames.map((game) => [game.teamAId, game.teamBId] as const)
  );
  const confident = evidenceDiscount(
    { games: effective, residualScale: adjusted.residualScale },
    teams.filter(isClub).map((team) => team.id)
  );
  const ratingVariance = ratingVarianceOver(
    adjusted.ratings,
    teams.filter(isClub).map((team) => team.id)
  );
  const rows = teams
    /*
     * Everyone is in the fit above, because every one of them was somebody's opponent. Only clubs
     * go in the table: not a slot, which names nobody, and not a club known only from somebody
     * else's schedule, whose record here is a fraction of a season it would be ranked on.
     */
    .filter(isClub)
    .map((team): ScoutRankingRow => {
      const { wins, losses, ties } = records.get(team.id) ?? NO_RECORD;
      const gamesPlayed = adjusted.games.get(team.id) ?? 0;
      return {
        teamId: team.id,
        teamName: team.name,
        isMine: myTeamId ? team.id === myTeamId : Boolean(team.isMine),
        rank: 0,
        rating: confident(adjusted.ratings.get(team.id) ?? 0, effective.get(team.id) ?? 0),
        pointRating: adjusted.ratings.get(team.id) ?? 0,
        ratingError: ratingErrorOf(effective.get(team.id) ?? 0, adjusted.residualScale),
        ratingVariance,
        ...startOf(communities, team.id),
        record: `${wins}-${losses}${ties ? `-${ties}` : ""}`,
        wins,
        losses,
        ties,
        games: gamesPlayed,
        rawMargin: adjusted.rawMargin.get(team.id) ?? 0,
        strengthOfSchedule: adjusted.strengthOfSchedule.get(team.id) ?? 0,
        sosRank: 0,
        crossAgeGames: 0,
        componentSize: pieces.sizeOf(team.id),
        componentId: pieces.pieceOf(team.id),
        comparable: pieces.largest !== null && pieces.pieceOf(team.id) === pieces.largest,
        fromGameChanger: hasGcLinks(team),
      };
    });

  return rankRows(rows, opponentWeb(pairs));
};

/**
 * A day nothing is ahead of, for a caller that is reading history rather than a live table.
 *
 * `scoutRatingGames` leaves out a game dated after today, because you cannot score a game early.
 * A backtest has no "today" — it is handed a set of games and cuts them in time itself — so it
 * says so with this rather than inheriting the afternoon it happens to run on.
 */
export const EVERY_DAY = "9999-12-31";

/** The test `scoutRatingGames` puts each game to, one game at a time (`ratingFilter`). */
export type RatingFilter = {
  /** In the page's pool, played and scored by the day given, and in the half asked for. */
  counts: (game: ScoutGame) => boolean;
  /**
   * The age gap between the sides as the fit reads it (`ageGapYears`): years of
   * `AGE_GAP_RUNS_PER_YEAR` runs, each level's step at what it is worth; 0 when either side's level
   * is unknown.
   */
  ageGap: (game: ScoutGame) => number;
  /** Side A's level less side B's in plain years, which is what a person is told of a game. */
  levelsApart: (game: ScoutGame) => number;
};

/**
 * Whether a game counts toward one page's rating, and the age gap the fit reads off it: what
 * `scoutRatingGames` asks of every game in the pool, less whether the roster holds both sides.
 *
 * Its own function for a reader that holds games one club at a time rather than the pool. A device
 * working out what each of a club's games did holds that club's card and the page's board, and has
 * to pick out of the card exactly the games the board's fit read. Asking the same question in the
 * same code means the device and the server cannot disagree about which pages a page's pool
 * spans, whether a game was played by the board's day, or which half a game fell in. The roster
 * check stays with `scoutRatingGames`, because a device has no roster: whether both sides were
 * fitted is something the board itself tells it.
 */
export const ratingFilter = (
  ageGroupId: string,
  ageGroups: AgeGroup[],
  /** One half of the year, or the whole of it when left out (`scoutRatingGames`). */
  segment?: SeasonSegment,
  /** The day to judge "has this been played yet" against, as an ISO day (`scoutRatingGames`). */
  today: string = todayIsoDay()
): RatingFilter => {
  const index = indexGroups(ageGroups);
  const pool = new Set(rankingPoolGroupIds(ageGroupId, ageGroups));
  return {
    counts: (game) =>
      pool.has(game.ageGroupId) &&
      countsTowardRating(game, today) &&
      /*
       * Last year's squad's games, listed under this year's id, are not this squad's results —
       * and with a half named, this is also what keeps the other half out. A game with no date
       * is in the year but in neither half, so it informs the year's table and neither board.
       */
      inSegment(game.date, index.year(game.ageGroupId), segment),
    ageGap: (game) => ageGapOf(sideLevelsWith(game, index)),
    levelsApart: (game) => levelsApart(sideLevelsWith(game, index)),
  };
};

/**
 * The games one page's rating is fitted over, each with the age gap between the two sides.
 *
 * Pulled out of the fit so that anything measuring the model — a hold-out backtest, a comparison
 * of one age-gap prior against another — reads exactly the games the rankings read. A measurement
 * over a different set of games than the thing it is measuring is not a measurement of it.
 */
export const scoutRatingGames = (
  ageGroupId: string,
  teams: ScoutTeam[],
  games: ScoutGame[],
  ageGroups: AgeGroup[],
  /**
   * One half of the year, or the whole of it when left out.
   *
   * A half is fitted on its own games alone — not on the year's, filtered afterwards — because a
   * rating fitted over both halves has read the spring before saying who was best in the autumn.
   */
  segment?: SeasonSegment,
  /**
   * The day to judge "has this been played yet" against, as an ISO day.
   *
   * The live tables want the real one: a row carrying a score on a day still to come is somebody's
   * mistake and must not rate anybody. A backtest wants `EVERY_DAY` instead, because it is a
   * historical exercise over a fixed set of games that it splits in time itself — filtered by the
   * wall clock it would score differently depending on the afternoon it was run on.
   */
  today: string = todayIsoDay()
): Array<{ game: ScoutGame; ageGap: number }> => {
  const rates = ratingFilter(ageGroupId, ageGroups, segment, today);
  // A game whose team is missing from the roster cannot be rated — there is nothing to rate.
  const teamById = new Map(teams.map((team) => [team.id, team]));
  return games
    .filter(
      (game) => rates.counts(game) && teamById.has(game.teamAId) && teamById.has(game.teamBId)
    )
    .map((game) => ({ game, ageGap: rates.ageGap(game) }));
};

/** One page's games as the fit reads them: the row, and the age gap between the two sides. */
export type RatedScoutGame = { game: ScoutGame; ageGap: number };

/**
 * The table, from a set of games already chosen.
 *
 * Split from the selection above it so that a caller can rank a pool the selection would never
 * hand it. A what-if is exactly that caller: the game it asks about is dated in a day that has not
 * happened and carries a score, which is the one shape `countsTowardRating` exists to reject, so
 * splicing it into the pool and re-selecting drops it and answers the question that was not asked.
 * Measured: appending a future-dated 20-0 win to a four-club pool moved the winner not at all —
 * same rank, same record, same rating to three decimals — while the same game dated yesterday
 * moved it from #4 to #3 and from -2.656 to -0.443 (with the cap at 8, as it then was).
 *
 * `games` is still the whole pool rather than the rated slice, because a club's home age level is
 * a fact about its season and is read off every game it played, not off the ones this page counts.
 */
export const rankScoutPool = (
  ageGroupId: string,
  teams: ScoutTeam[],
  games: ScoutGame[],
  rated: readonly RatedScoutGame[],
  myTeamId: string | undefined,
  ageGroups: AgeGroup[]
): ScoutRankingRow[] =>
  rankScoutPoolWithScale(ageGroupId, teams, games, rated, myTeamId, ageGroups).rows;

/**
 * `rankScoutPool`'s board, and the residual scale its fit read off (`residualScale`): the one part
 * of a shown rating that is not linear in a game's margin, which the what-if curve needs to draw
 * the discount exactly at every margin rather than on a straight line between two (`whatIfCurve`).
 */
export const rankScoutPoolWithScale = (
  ageGroupId: string,
  teams: ScoutTeam[],
  games: ScoutGame[],
  rated: readonly RatedScoutGame[],
  myTeamId: string | undefined,
  ageGroups: AgeGroup[],
  /** The webs of `rated`'s games, when a caller fitting the same schedule again has them. */
  web?: OpponentWeb
): { rows: ScoutRankingRow[]; residualScale: number } => {
  const index = indexGroups(ageGroups);
  if (!isRankedAgeLevel(index.level(ageGroupId))) return { rows: [], residualScale: 0 };
  const fit = fitScoutYear(index.year(ageGroupId), teams, games, rated, ageGroups);
  return {
    rows: rowsOfYearFit(fit, ageGroupId, myTeamId, ageGroups, web),
    residualScale: fit.adjusted.residualScale,
  };
};

/**
 * A squad year's fit, before any page is cut from it.
 *
 * Nothing in here reads the page. Every page of a year is fitted over the same games — the year's,
 * whichever page is asked for — so the ratings, the records, the clubs' home levels and the pieces
 * of the schedule are the same whichever page is being built, and a page is a cut of this: the
 * clubs at home on it, ranked among themselves. Fitting it once and cutting each page from it is
 * what lets the rankings worker switch pages without refitting the year (`createRankingsHandler`).
 */
export type ScoutYearFit = {
  /** Every team a rated game names: the fit's unknowns, in the fit's order (`fitOrder.ts`). */
  nodes: ScoutTeam[];
  /** The teams each page has a rated game filed on, by page. */
  filedByPage: Map<string, Set<string>>;
  adjusted: OpponentAdjustedRatings;
  /** Each team's games weighed by its opponents' (`effectiveGames`): what the discount reads. */
  effective: Map<string, number>;
  /**
   * The schedule's communities, which set where each node's rating started (`startingLevels`):
   * read off the same games as the fit, before it.
   */
  communities: ScheduleCommunities;
  homeLevels: Map<string, number | undefined>;
  records: Map<string, WinLoss>;
  /** How many of each team's games crossed a level. */
  crossAgeCounts: Map<string, number>;
  /**
   * The games the fit read, each with its age gap, in the order it read them (`fitOrder.ts`): the
   * very rows it was handed, kept so that what each game did to a rating can be worked out against
   * the fit that rated it rather than against a second selection that might differ from it.
   */
  rated: readonly RatedScoutGame[];
  /**
   * The centre the discount measures each club's evidence against (`discountMiddle`), over the
   * year's clubs. Kept because no reader of one club's games can rebuild it: it is a mean over the
   * whole year.
   */
  middle: number;
  confident: (rating: number, games: number) => number;
  pieces: ReturnType<typeof scheduleComponents>;
  /**
   * The ridge the fit was solved with, and the one its evidence (weighed games, discount, error)
   * was read with: both `SCOUT_SHRINKAGE` on every board, and a research sweep's own otherwise.
   */
  ridge: number;
  evidenceRidge: number;
  /** The variance of its own ratings over the year's clubs (`ratingVarianceOver`), each row's. */
  ratingVariance: number;
};

/**
 * The rows `fitScoutYear` hands the solver for `rated`, in the same order: each game's margin, its
 * age gap, and its recency weight, read over these games alone. Its own function so a second solve
 * over the very rows a year was fitted on can be made without rebuilding them some other way: the
 * starting level's re-measure (`compareClosedLevels`) solves each weekly cut once more.
 *
 * The very rows only when handed the fit's own games (`ScoutYearFit.rated`), which are in the
 * fit's order (`fitOrder.ts`). The games a fit was given, in the caller's order, make the same
 * rows in another order, and the weights' mean and every sum over the rows then differ from the
 * fit's in their last digits; the re-measure read those until 28 December 2026.
 */
export const yearFitGames = (rated: readonly RatedScoutGame[]): RatingGame[] => {
  const weights = recencyWeightsFor(rated.map(({ game }) => game));
  return rated.map(({ game, ageGap }, at) => ({
    home: game.teamAId,
    away: game.teamBId,
    homeMargin: ratedMargin(game)!,
    // Team A is simply the side entered first, not the home team.
    neutral: true,
    ...(ageGap ? { ageGap } : {}),
    ...(weights ? { weight: weights[at] ?? 1 } : {}),
  }));
};

/**
 * The fit's settings a research sweep varies (`modelSweep.ts`): the cap on a game's margin, the
 * ridge's pull toward a club's starting level, and the ridge the evidence is read with (each club's
 * weighed games, the discount from its fitted rating to the shown one, and its error:
 * `effectiveGames`, `discountMiddle`, `ratingErrorOf`). Left out, the boards' own: `RATING_CAP`
 * and `SCOUT_SHRINKAGE` for both ridges. The evidence's stays `SCOUT_SHRINKAGE` when only the
 * fit's is moved, so a setting that names the fit's ridge alone moves the fit and nothing else.
 * `standardErrors` is how many of a club's errors the shown rating sits below the fit's
 * (`EVIDENCE_STANDARD_ERRORS` when left out). Nothing in the app passes any of them.
 */
export type ScoutFitTuning = {
  cap?: number;
  shrinkage?: number;
  evidence?: number;
  standardErrors?: number;
  /**
   * A ridge read off how much the year's clubs have played, in place of `shrinkage`: this many
   * games over the median club's rated games in the fit, held between `GAMES_RIDGE_BOUNDS`
   * (`ridgeOverGames`), and the evidence's ridge with it unless `evidence` names its own. The sweep
   * of 18 November 2026 found the ridge best for the chances lower the more a cut's clubs had
   * played, about 0.5 to 0.75 on September's boards and 0.25 or below on October's and November's.
   */
  ridgeOverGames?: number;
};

/**
 * The variance of a fit's own ratings over `ids` (the year's clubs a board could list): what a
 * matchup's margin is shrunk against (`matchupMarginShare`). 0 for no club.
 */
export const ratingVarianceOver = (
  ratings: ReadonlyMap<string, number>,
  ids: readonly string[]
): number => {
  if (ids.length === 0) return 0;
  const values = ids.map((id) => ratings.get(id) ?? 0);
  const centre = values.reduce((sum, rating) => sum + rating, 0) / values.length;
  return values.reduce((sum, rating) => sum + (rating - centre) ** 2, 0) / values.length;
};

/** The least and most a ridge read off the year's games (`ridgeOverGames`) comes to. */
export const GAMES_RIDGE_BOUNDS = { low: 0.1, high: 1.5 } as const;

/**
 * `perMedian` games over the median club's rated games, over the clubs a board could list (no
 * club known only by name and no slot), held between `GAMES_RIDGE_BOUNDS`: the high bound for a
 * year whose median club has played nothing. A research setting (`ScoutFitTuning.ridgeOverGames`).
 */
export const ridgeOverGames = (
  perMedian: number,
  nodes: readonly ScoutTeam[],
  rated: readonly RatedScoutGame[]
): number => {
  const played = new Map<string, number>();
  rated.forEach(({ game }) => {
    played.set(game.teamAId, (played.get(game.teamAId) ?? 0) + 1);
    played.set(game.teamBId, (played.get(game.teamBId) ?? 0) + 1);
  });
  const counts = nodes
    .filter((team) => !team.placeholder && !team.nameOnly)
    .map((team) => played.get(team.id) ?? 0)
    .sort((a, b) => a - b);
  const half = Math.floor(counts.length / 2);
  const median =
    counts.length === 0
      ? 0
      : counts.length % 2 === 1
        ? (counts[half] ?? 0)
        : ((counts[half - 1] ?? 0) + (counts[half] ?? 0)) / 2;
  if (median <= 0) return GAMES_RIDGE_BOUNDS.high;
  return Math.min(GAMES_RIDGE_BOUNDS.high, Math.max(GAMES_RIDGE_BOUNDS.low, perMedian / median));
};

export const fitScoutYear = (
  year: number | undefined,
  teams: ScoutTeam[],
  games: ScoutGame[],
  given: readonly RatedScoutGame[],
  ageGroups: AgeGroup[],
  tuning: ScoutFitTuning = {}
): ScoutYearFit => {
  const active = new Set<string>();
  given.forEach(({ game }) => {
    active.add(game.teamAId);
    active.add(game.teamBId);
  });
  /*
   * Its clubs and its games in the fit's own order (`fitOrder.ts`), not the order either is stored
   * in, before anything reads them: the communities walk the clubs in turn and every sum below is
   * added in the games' order, so the stored order would otherwise decide part of every rating.
   */
  const nodes = clubsInFitOrder(teams.filter((team) => active.has(team.id)));
  const nodeIds = nodes.map((team) => team.id);
  const rated = gamesInFitOrder(given, nodeIds);
  const ratedGames = rated.map(({ game }) => game);

  const filedByPage = new Map<string, Set<string>>();
  ratedGames.forEach((game) => {
    let filed = filedByPage.get(game.ageGroupId);
    if (!filed) {
      filed = new Set<string>();
      filedByPage.set(game.ageGroupId, filed);
    }
    filed.add(game.teamAId);
    filed.add(game.teamBId);
  });
  const pairs = ratedGames.map((game) => [game.teamAId, game.teamBId] as [string, string]);

  /*
   * Over the same games the fit reads, so "the piece this club is in" means the piece the ridge
   * holds to its own average. Nodes rather than rows: a club reaches the rest of the table through
   * whatever it played, including sides listed on other pages and stand-ins, all of which are in
   * the fit. Before the fit, since the communities they are split into decide where each rating
   * starts (`scheduleCommunities.ts`); both read the schedule alone, never a rating.
   */
  const pieces = scheduleComponents(nodeIds, pairs);
  const communities = scheduleCommunities(nodeIds, pairs, pieces);

  const ridge =
    tuning.ridgeOverGames === undefined
      ? (tuning.shrinkage ?? SCOUT_SHRINKAGE)
      : ridgeOverGames(tuning.ridgeOverGames, nodes, rated);
  const adjusted = buildOpponentAdjustedRatings(nodeIds, yearFitGames(rated), {
    cap: tuning.cap ?? RATING_CAP,
    shrinkage: ridge,
    priorCentre: startingLevels(communities),
  });

  /*
   * Over the whole year, not the half. A club's age level is a fact about the club for the season,
   * so it is on the same page in both halves — a club that appears on the 9U board in the autumn
   * must not move to the 10U board in the spring because of which games fell where.
   */
  const homeLevels = homeLevelsForYear(year, nodes, games, ageGroups);

  const records = recordsFor(ratedGames);
  // Likewise counted once: how many of each team's games crossed a level.
  const crossAgeCounts = new Map<string, number>();
  rated.forEach(({ game, ageGap }) => {
    if (ageGap === 0) return;
    crossAgeCounts.set(game.teamAId, (crossAgeCounts.get(game.teamAId) ?? 0) + 1);
    crossAgeCounts.set(game.teamBId, (crossAgeCounts.get(game.teamBId) ?? 0) + 1);
  });
  /*
   * Centred on the year's clubs, which is the same set whichever page is being built — so a club's
   * shown rating is the same number wherever it is listed, and an 8U that played up is still on
   * the same scale as the 9Us it played.
   */
  const evidence =
    tuning.evidence ?? (tuning.ridgeOverGames === undefined ? SCOUT_SHRINKAGE : ridge);
  const effective = effectiveGames(
    adjusted,
    rated.map(({ game }) => [game.teamAId, game.teamBId] as const),
    evidence
  );
  const middle = discountMiddle(
    { games: effective, residualScale: adjusted.residualScale },
    nodes.filter((team) => !team.placeholder && !team.nameOnly).map((team) => team.id),
    evidence
  );
  const confident = discountAbout(
    middle,
    adjusted.residualScale,
    evidence,
    tuning.standardErrors ?? EVIDENCE_STANDARD_ERRORS
  );
  return {
    nodes,
    filedByPage,
    adjusted,
    effective,
    communities,
    homeLevels,
    records,
    crossAgeCounts,
    rated,
    middle,
    confident,
    pieces,
    ridge,
    evidenceRidge: evidence,
    ratingVariance: ratingVarianceOver(
      adjusted.ratings,
      nodes.filter((team) => !team.placeholder && !team.nameOnly).map((team) => team.id)
    ),
  };
};

/**
 * The year fit a page is cut from: the year's rated games (`scoutRatingGames`) fitted once. Null
 * for a page with no table of its own, a level too young to rank, so nothing is fitted for it.
 */
export const fitScoutYearFor = (
  ageGroupId: string,
  teams: ScoutTeam[],
  games: ScoutGame[],
  ageGroups: AgeGroup[],
  segment?: SeasonSegment,
  today: string = todayIsoDay()
): ScoutYearFit | null => {
  const index = indexGroups(ageGroups);
  if (!isRankedAgeLevel(index.level(ageGroupId))) return null;
  const rated = scoutRatingGames(ageGroupId, teams, games, ageGroups, segment, today);
  return fitScoutYear(index.year(ageGroupId), teams, games, rated, ageGroups);
};

/**
 * The squad year `fitScoutYearFor` fits a page's pool for: the page's own, read as every fit reads
 * a page (`indexGroups`), off the last age group of its id. Ids are minted unique, but a restore
 * can repeat one across years, and then two pages of one pool are fitted for different years, so
 * anything that keeps a fit for reuse has to tell them apart by this.
 */
export const scoutFitYear = (ageGroupId: string, ageGroups: AgeGroup[]): number | undefined =>
  indexGroups(ageGroups).year(ageGroupId);

/**
 * Whether `fitScoutYearFor` fits anything for a page: its level, read as every fit reads one, is
 * old enough to rank. A page that is not has no table, so a pool's answer kept from another page
 * is never its answer.
 */
export const scoutFitRanks = (ageGroupId: string, ageGroups: AgeGroup[]): boolean =>
  isRankedAgeLevel(indexGroups(ageGroups).level(ageGroupId));

const NO_TEAMS: ReadonlySet<string> = new Set();

/**
 * One page's table, cut from its year's fit: the clubs at home on the page, ranked. `web` is the
 * webs of the fit's games (`opponentWeb`), worked out from the fit when left out.
 */
export const rowsOfYearFit = (
  fit: ScoutYearFit,
  ageGroupId: string,
  myTeamId: string | undefined,
  ageGroups: AgeGroup[],
  web?: OpponentWeb
): ScoutRankingRow[] => {
  const level = indexGroups(ageGroups).level(ageGroupId);
  if (!isRankedAgeLevel(level)) return [];
  const { nodes, adjusted, effective, homeLevels, records, crossAgeCounts, confident, pieces } =
    fit;
  const filedHere = fit.filedByPage.get(ageGroupId) ?? NO_TEAMS;
  // A page with no readable level (a legacy group) lists whoever played there, as it always has.
  const belongsHere = (teamId: string): boolean => {
    if (level === undefined) return filedHere.has(teamId);
    const home = homeLevels.get(teamId);
    return home === level || (home === undefined && filedHere.has(teamId));
  };

  const rows = nodes
    /*
     * Both kinds of non-club are in the fit as opponents and out of the table: a slot, which names
     * nobody, and a club known only from somebody else's schedule, whose record here is a fraction
     * of its season and would rank against clubs whose whole season is present.
     */
    .filter((team) => !team.placeholder && !team.nameOnly && belongsHere(team.id))
    .map((team): ScoutRankingRow => {
      const { wins, losses, ties } = records.get(team.id) ?? NO_RECORD;
      const crossAgeGames = crossAgeCounts.get(team.id) ?? 0;
      const ageLevel = homeLevels.get(team.id);
      const gamesPlayed = adjusted.games.get(team.id) ?? 0;
      return {
        teamId: team.id,
        teamName: team.name,
        isMine: myTeamId ? team.id === myTeamId : Boolean(team.isMine),
        rank: 0,
        rating: confident(adjusted.ratings.get(team.id) ?? 0, effective.get(team.id) ?? 0),
        pointRating: adjusted.ratings.get(team.id) ?? 0,
        ratingError: ratingErrorOf(effective.get(team.id) ?? 0, adjusted.residualScale),
        ratingVariance: fit.ratingVariance,
        ...startOf(fit.communities, team.id),
        record: `${wins}-${losses}${ties ? `-${ties}` : ""}`,
        wins,
        losses,
        ties,
        games: gamesPlayed,
        rawMargin: adjusted.rawMargin.get(team.id) ?? 0,
        strengthOfSchedule: adjusted.strengthOfSchedule.get(team.id) ?? 0,
        sosRank: 0,
        ...(ageLevel === undefined ? {} : { ageLevel }),
        crossAgeGames,
        componentSize: pieces.sizeOf(team.id),
        componentId: pieces.pieceOf(team.id),
        comparable: pieces.largest !== null && pieces.pieceOf(team.id) === pieces.largest,
        fromGameChanger: hasGcLinks(team),
      };
    });

  return rankRows(rows, web ?? webOfYearFit(fit));
};

/**
 * Each year fit's webs of games (`opponentWeb`), over the very games it read, worked out once
 * however many pages are cut from it.
 */
const yearFitWebs = new WeakMap<ScoutYearFit, OpponentWeb>();
const webOfYearFit = (fit: ScoutYearFit): OpponentWeb => {
  const known = yearFitWebs.get(fit);
  if (known) return known;
  const web = opponentWeb(fit.rated.map(({ game }) => [game.teamAId, game.teamBId] as const));
  yearFitWebs.set(fit, web);
  return web;
};

const buildPooledTeamRankings = (
  ageGroupId: string,
  teams: ScoutTeam[],
  games: ScoutGame[],
  myTeamId: string | undefined,
  ageGroups: AgeGroup[],
  segment?: SeasonSegment
): ScoutRankingRow[] =>
  rankScoutPool(
    ageGroupId,
    teams,
    games,
    scoutRatingGames(ageGroupId, teams, games, ageGroups, segment),
    myTeamId,
    ageGroups
  );

/**
 * Whether two rows have never been compared, by any chain of opponents.
 *
 * Off the piece each is in, which is the whole point: the question is not "have these two played"
 * but "is there any path of results between them at all". A club three opponents removed is
 * compared; a club in another piece of the schedule is not, however many games either has played.
 *
 * On the piece's identity rather than its size, because two different islands of the same size are
 * still two different zeros — comparing sizes would call them compared, which is the exact error
 * this function exists to name.
 */
const notCompared = (a: ScoutRankingRow, b: ScoutRankingRow): boolean =>
  a.componentId !== b.componentId;

/** Widest projected margin a matchup preview will state, in runs. */
export const MATCHUP_MARGIN_CAP = 14;
/**
 * Win probability never leaves this range. Youth baseball has no locks, and a model that says 99%
 * is claiming a certainty the sport does not have.
 */
export const MATCHUP_PROBABILITY_FLOOR = 0.08;

/**
 * The spread of the odds curve at 8U, in runs: the projected margin that moves a matchup from even
 * to about 73%, and 0.11 of a run wider for each year of age above it (`matchupOddsSpread`).
 */
export const MATCHUP_ODDS_SPREAD_AT_8U = 4.125;
export const MATCHUP_ODDS_SPREAD_PER_YEAR = 0.11;

/**
 * How far apart two teams' projected margin has to be for the odds to reach about 73%, at the age
 * level the matchup is played at.
 *
 * It was 2.8 runs at every level, and on games the ratings had not seen it was overconfident. On
 * the pool of 26 September, fitted up to 13, 19 and 20 September and scored on the 25,000, 18,600
 * and 9,100 games between clubs after each, the favourite it called at about 75% won 69 to 71% of
 * the time, and at about 85% won 82 to 83%. The spread that fitted best also grew with age, where a
 * margin says less about who wins, and a spread rising 0.09 of a run a year from 2.95 replaced it.
 *
 * That was fitted to ratings capped at 8. `RATING_CAP` at 12 lets a rating stretch further, so the
 * same odds need a wider spread. Refitted the same way on the same pool, now through the app's own
 * fit and shown ratings (`fitScoutYearFor`, `rowsOfYearFit`), the best straight line at each of the
 * three cuts ran from 3.55 to 3.95 at 8U and rose 0.09 to 0.12 a year; the same fit on ratings
 * capped at 8 came close to the old line (2.85 to 3.10 at 8U about its 2.95, rising 0.10 to 0.11
 * against its 0.09), which is the check that the method measures what it did before. The average,
 * 3.75 rising 0.10 a year, lowered the log loss against cap 8 on its old line at every cut (0.6042
 * to 0.6012, 0.5980 to 0.5949, 0.5864 to 0.5842) and the Brier score likewise (0.2088 to 0.2076,
 * 0.2061 to 0.2049, 0.2009 to 0.2001), and the favourite it called at about 75% won 73 to 75% of
 * the time and at about 85% won 85 to 86.5%. Cap 12 on the old line was worse than either (0.6067,
 * 0.5984, 0.5871): the cap and the curve move together or not at all. Of the ten levels at three
 * cuts, 23 of the 30 improved; the seven that did not were 10U to 18U by at most 0.0034, on 205 to
 * 1,610 games each.
 *
 * A tenth wider since 27 October 2026. The model sweep (`scripts/modelSweep.ts`) read the cloud copy
 * that day, fitted the 2027 squad year as its boards would have been on 1, 8 and 15 September, and
 * scored the 124,311 later decided games between two clubs one board lists on the chances the board
 * showed: on 3.75 rising 0.10 a year the favourite was called 1.7 to 3.3 points too sure from 60% to
 * 90% (72.4% said, 69.1% won between 70 and 75%), and the whole curve a twentieth, a tenth and three
 * twentieths wider lowered the log loss by 0.0006, 0.0008 and 0.0008 (z 6.3, 4.6 and 3.1, a club's
 * games read together, `pairedImprovement`) and the Brier score by 0.0002 to 0.0003, a fifth wider
 * by less and three tenths wider not at all. A tenth wider is 4.125 at 8U rising 0.11 a year. The
 * margin a matchup states is unchanged, and so is every rating: the curve reads them, nothing more.
 *
 * A level outside 8U to 18U, where the pool had nothing to measure, is read as the nearer end; a
 * matchup with no level is read at 12U, whose spread is now 4.565 (4.15 before the tenth).
 */
export const matchupOddsSpread = (ageLevel?: number): number => {
  const level = ageLevel === undefined || !Number.isFinite(ageLevel) ? 12 : clamp(ageLevel, 8, 18);
  return MATCHUP_ODDS_SPREAD_AT_8U + MATCHUP_ODDS_SPREAD_PER_YEAR * (level - 8);
};

/**
 * How wide the odds curve is about two clubs whose ratings were known exactly, as a share of the
 * curve's spread at their age (`matchupOddsSpread`), and how much each club's own uncertainty
 * widens it from there: the width is `sqrt((share × spread)² + weight × (errorA² + errorB²))`, each
 * error the club's `ratingSpread` over its weighed games, the one the shown rating's discount reads
 * (`ScoutRankingRow.ratingError`). See `matchupOddsWidth` for what was measured.
 */
export const MATCHUP_ODDS_PROVEN_SHARE = 0.6;
export const MATCHUP_ODDS_ERROR_WEIGHT = 2.4;

/** Each side's `ratingError`, the first club's as `a`. */
export type MatchupErrors = { a: number; b: number };

/**
 * The width of one matchup's odds curve: narrower about two clubs that have proved what they are,
 * as wide as `matchupOddsSpread` or wider about two that have not, and `matchupOddsSpread` itself
 * where either side's error is not known (a row of a board built before rows carried one).
 *
 * One width for every matchup was a compromise between thin records and proven ones, and it could
 * not be right about both. The model sweep (`scripts/modelSweep.ts`) read the cloud copy on 6
 * November 2026, its boards as they would have been on 1, 8 and 15 September and on 1, 8 and 15
 * October. On September's, where a club of the squad year had played little, the single curve was
 * 1.5 points too sure of the favourite where the thinner club stood on under two weighed games and
 * 6.1 points not sure enough where it stood on eight or more; on October's, with two more months of
 * games, it was not sure enough almost throughout (favourites given 72.4% won 75.9%, given 87.2%
 * won 91.9%), 2.9 points on the games under three weeks ahead. Widening each matchup by its two
 * errors on a curve narrower about a proven pair fitted both. Of twelve such settings, 0.6 of the
 * spread and 1.6 of the two errors' variance did best over both months: on October's boards it
 * lowered the log loss by 0.0025 (z 8.0, a club's games read together, `pairedImprovement`), 0.0029
 * on the games under three weeks ahead (z 8.3), where the favourite was then 1.1 points short where
 * the single curve was 2.9; on September's it was level (0.0002, z 1.0) and 0.0009 better on the
 * games under three weeks ahead (z 3.2). On October's boards every band of the thinner club's
 * evidence came within a point; on September's the proven pairs' 6.1 points closed to 2.5. It moves
 * no rating and no margin: the curve reads them, nothing more.
 *
 * The weight is 2.4 since 17 November 2026, when the ridge fell to half a game (`SCOUT_SHRINKAGE`).
 * A weaker pull lets a thin record's rating run further, and its error grows with it, so the odds
 * about a thin pair need more widening than 1.6 gave. On the sweep's read of that day, the ridge at
 * 0.5 on a weight of 1.6 was 0.0004 worse than the old model on September's boards, where most
 * pairs were thin. On 2.4 it was 0.0028 better there, and 0.0075 and 0.0059 on October's and
 * November's boards (z 8.2, 22.6 and 12.0), and with the shown rating 1.5 errors below the fit's,
 * as it is (`EVIDENCE_STANDARD_ERRORS`), 0.0021, 0.0070 and 0.0055. The share stays 0.6: 0.7 did
 * better on September's boards (0.0034 at one error) and worse on October's and November's (0.0066
 * and 0.0038).
 *
 * At 12U, where the single curve is 4.565 runs wide, the width about two clubs each half a run
 * uncertain is 2.950 runs, each a run 3.507, each two runs 5.167, and each two and a half 6.124
 * (2.881, 3.271, 4.506 and 5.244 on 1.6).
 */
export const matchupOddsWidth = (ageLevel?: number, errors?: MatchupErrors): number =>
  oddsWidthWith(ageLevel, errors, MATCHUP_ODDS_PROVEN_SHARE, MATCHUP_ODDS_ERROR_WEIGHT);

/**
 * `matchupOddsWidth` with its two settings named: the share of the age's spread about a proven pair
 * and the weight of the two errors' variance, which the model sweep moves (`modelSweep.ts`). At a
 * share of one and no weight it is the single curve of the age, to the digit.
 */
export const oddsWidthWith = (
  ageLevel: number | undefined,
  errors: MatchupErrors | undefined,
  share: number,
  weight: number
): number => {
  const spread = matchupOddsSpread(ageLevel);
  if (!errors || !Number.isFinite(errors.a) || !Number.isFinite(errors.b)) return spread;
  const proven = share * spread;
  const variance = weight * (errors.a ** 2 + errors.b ** 2);
  return variance > 0 ? Math.sqrt(proven * proven + variance) : proven;
};

/**
 * How hard a matchup's projected margin is pulled toward even by its two clubs' errors: the margin
 * stated is the shown ratings' gap times `V / (V + MATCHUP_MARGIN_SHRINK × (errorA² + errorB²))`
 * (`matchupMarginShare`), where `V` is the variance of the fit's own ratings over the year's clubs
 * (`ScoutRankingRow.ratingVariance`): the share of a gap that is the two clubs rather than the noise
 * in measuring them. The chance still reads the whole gap, on its own widened curve.
 *
 * The margin had read the whole gap, and a weaker ridge made it worse: the ridge of half a game
 * (`SCOUT_SHRINKAGE`, 18 November 2026) bettered every month's chances and left the margins 9.1%,
 * 3.4% and 1.1% further off than the old ridge's on the boards of September, October and November.
 * A margin carries none of the widening a chance has for an uncertain pair. The model sweep read the
 * cloud copy of 21 November 2026 (Actions run 44916980269) on those boards, scoring 172,866, 165,727
 * and 16,665 later games: the gap so shrunk had a squared error of 40.89, 35.80 and 32.90 runs²
 * against 45.89, 38.14 and 33.98 (10.9%, 6.1% and 3.2% less; z 39.8, 27.8 and 10.4), and less than
 * the old ridge's 42.08, 36.89 and 33.58. Shrunk by half or by two was close behind (run 44601244858).
 * The fit's own ratings' gap shrunk the same way was as good, 40.89, 35.78 and 32.83, but named the
 * other club than the chance on 5.6%, 4.8% and 3.8% of games, where a forecast's headline names the
 * chance's favourite and states the margin's size (`forecastWords`). The shown gap shrunk never does.
 */
export const MATCHUP_MARGIN_SHRINK = 1;

/**
 * The share of a matchup's gap its projected margin states, at `shrink` of the two errors' variance
 * (`MATCHUP_MARGIN_SHRINK` when left out; a research sweep reads others): one, the whole gap, at a
 * shrink of nought, or where either error or the year's variance is not known (a row of a board built before
 * rows carried them), so such a margin reads as it always has.
 */
export const matchupMarginShare = (
  errors: MatchupErrors | undefined,
  variance: number | undefined,
  shrink: number = MATCHUP_MARGIN_SHRINK
): number => {
  if (!errors || !Number.isFinite(errors.a) || !Number.isFinite(errors.b)) return 1;
  if (variance === undefined || !Number.isFinite(variance) || variance <= 0) return 1;
  return variance / (variance + shrink * (errors.a ** 2 + errors.b ** 2));
};

/**
 * The variance of the year's ratings two rows carry (`ScoutRankingRow.ratingVariance`), the mean of
 * the two, which is either's on two rows of one board; undefined where either carries none.
 */
export const matchupVarianceOf = (
  a: Pick<ScoutRankingRow, "ratingVariance">,
  b: Pick<ScoutRankingRow, "ratingVariance">
): number | undefined =>
  a.ratingVariance === undefined || b.ratingVariance === undefined
    ? undefined
    : (a.ratingVariance + b.ratingVariance) / 2;

/** The two rows' errors, where both carry one: what `matchupOddsWidth` widens a matchup by. */
export const matchupErrorsOf = (
  a: Pick<ScoutRankingRow, "ratingError">,
  b: Pick<ScoutRankingRow, "ratingError">
): MatchupErrors | undefined =>
  a.ratingError === undefined || b.ratingError === undefined
    ? undefined
    : { a: a.ratingError, b: b.ratingError };

/**
 * The same margin clamp and logistic shape `predictionEngine.ts` uses for League Standings' own
 * matchups, on a curve as wide as the matchup's age and its two clubs' evidence make it
 * (`matchupOddsWidth`) rather than League's flat 2.8: League rates a season's games under the
 * league's own cap, and this curve is fitted to ratings capped at `RATING_CAP`. Without the two
 * clubs' errors it reads the single curve of their age (`matchupOddsSpread`), as it did before
 * rows carried them. Deliberately ignores home-field advantage: Team Rankings games are treated as
 * neutral-site.
 */
export const predictMatchup = (
  ratingA: number,
  ratingB: number,
  ageLevel?: number,
  errors?: MatchupErrors,
  variance?: number
) => {
  const gap = ratingA - ratingB;
  const margin = clamp(gap, -MATCHUP_MARGIN_CAP, MATCHUP_MARGIN_CAP);
  const winProbA = clamp(
    1 / (1 + Math.exp(-margin / matchupOddsWidth(ageLevel, errors))),
    MATCHUP_PROBABILITY_FLOOR,
    1 - MATCHUP_PROBABILITY_FLOOR
  );
  // The chance reads the whole gap; the margin states the share of it that is the clubs.
  const projectedMargin = clamp(
    gap * matchupMarginShare(errors, variance),
    -MATCHUP_MARGIN_CAP,
    MATCHUP_MARGIN_CAP
  );
  return { projectedMargin, winProbA, winProbB: 1 - winProbA };
};

const tierFor = (winProb: number): MatchupTier =>
  winProb > 0.6 ? "Favored" : winProb < 0.4 ? "Underdog" : "Toss-up";

/**
 * One club against another, from the first club's bench: the projected margin, its chance to win,
 * the tier that chance falls in, and whether anything in the pool joins the two at all.
 *
 * The scouting report's lists and Compare with's forecast both come from here, so a club set beside
 * the report reads the same numbers it would if it were added to the report by name.
 */
export const previewMatchup = (
  forRow: ScoutRankingRow,
  opponent: ScoutRankingRow
): MatchupPreview => {
  const { projectedMargin, winProbA } = predictMatchup(
    forRow.rating,
    opponent.rating,
    forRow.ageLevel ?? opponent.ageLevel,
    matchupErrorsOf(forRow, opponent),
    matchupVarianceOf(forRow, opponent)
  );
  return {
    opponentId: opponent.teamId,
    opponentName: opponent.teamName,
    opponentRank: opponent.rank,
    projectedMargin,
    winProb: winProbA,
    tier: tierFor(winProbA),
    unconnected: notCompared(forRow, opponent),
  };
};

/** For the given team, project the result against every other team in the same ranked pool,
 * ordered by opponent rank. */
/** How many of the national table the scouting report shows without being asked. */
export const SCOUT_REPORT_NATIONAL_TOP = 25;
/** And how many of the scouted team's own state. */
export const SCOUT_REPORT_STATE_TOP = 10;

export type ScoutingReport = {
  /** The best in the pool, by rank. */
  national: MatchupPreview[];
  /** The best in the scouted team's own state, by rank within it. */
  state: MatchupPreview[];
  /** Which state those are, so the heading can say. Absent when the team has no state on it. */
  stateName?: string;
  /** Opponents asked for by name, whatever they rank. */
  picked: MatchupPreview[];
  /** Ranked teams besides this one — what the two lists are a slice of. */
  opponentCount: number;
};

/** A report for nobody: no team picked, or one that is not in this page's table. */
export const EMPTY_SCOUTING_REPORT: ScoutingReport = Object.freeze({
  national: [],
  state: [],
  picked: [],
  opponentCount: 0,
});

/**
 * One team against the opposition worth naming: the top of the national table, the top of its own
 * state, and anyone else asked for.
 *
 * It used to be every ranked team, which on a league of ten was a useful page and on a nationwide
 * pool is thousands of rows in rank order — a list nobody reads and nobody can find anything in.
 * The two that answer a real question are "how do we sit against the best" and "how do we sit
 * against the ones we might actually draw", and for the rest a name is faster than a scroll.
 *
 * A team in the national top 25 and in its own state's top 10 appears in both, because both lists
 * are answering their own question and a gap where a team should be is worse than a repeat.
 */
export const buildScoutingReport = (
  forTeamId: string,
  rows: ScoutRankingRow[],
  /** The clubs on the board, of which only where each is from is read. */
  teams: ReadonlyArray<Pick<ScoutTeam, "id" | "state">> = [],
  options: { pickedIds?: string[]; nationalTop?: number; stateTop?: number } = {}
): ScoutingReport => {
  const forRow = rows.find((row) => row.teamId === forTeamId);
  if (!forRow) return EMPTY_SCOUTING_REPORT;

  const nationalTop = options.nationalTop ?? SCOUT_REPORT_NATIONAL_TOP;
  const stateTop = options.stateTop ?? SCOUT_REPORT_STATE_TOP;
  const opponents = rows.filter((row) => row.teamId !== forTeamId);

  const preview = (opponent: ScoutRankingRow): MatchupPreview => previewMatchup(forRow, opponent);
  const byRank = (a: MatchupPreview, b: MatchupPreview) => a.opponentRank - b.opponentRank;

  const state = teams.find((team) => team.id === forTeamId)?.state;
  const stateRows = state
    ? filterRankingsByState(rows, teams, state)
        .filter((row) => row.teamId !== forTeamId)
        .slice(0, stateTop)
    : [];

  // Ranked by the state table, shown with their place in it: a state list numbered by national
  // rank would read #4, #87, #212 and mean nothing. The scouted team's own place is left as a gap
  // rather than closed up, because #1 and #3 is what its opponents are and renumbering them would
  // say otherwise.
  const picked = new Set(options.pickedIds ?? []);
  return {
    national: opponents
      .slice()
      .sort((a, b) => a.rank - b.rank)
      .slice(0, nationalTop)
      .map(preview)
      .sort(byRank),
    state: stateRows.map(preview).sort(byRank),
    ...(state ? { stateName: state } : {}),
    picked: opponents
      .filter((row) => picked.has(row.teamId))
      .map(preview)
      .sort(byRank),
    opponentCount: opponents.length,
  };
};

/** A game on a team's schedule that has not been played yet, with the projection for it. */
export type UpcomingMatchup = {
  gameId: string;
  /** As the source gave it, "2026-09-20". Empty when the schedule carries no date. */
  date: string;
  /** When it starts, where GameChanger said (`ScoutGame.startTs`): a day's games go in that order. */
  startTs?: string;
  event?: string;
  opponentId: string;
  opponentName: string;
  /**
   * Absent when the opponent has no rating on this page — a stand-in nobody has pulled, a club
   * whose own games are all on another page, or one that has not played yet. The game is still
   * listed, because a schedule is a fact and "we cannot rate them yet" is the honest answer.
   */
  opponentRank?: number;
  projectedMargin?: number;
  winProb?: number;
  tier?: MatchupTier;
  /** True when no chain of opponents joins the two, so the projection is not one. */
  unconnected?: boolean;
};

/**
 * The games still to be played on one team's schedule, each with the projection for it.
 *
 * This is the question a coach actually asks — not "how would we do against the country", but
 * "what happens on Saturday". A pulled GameChanger schedule carries its future fixtures with no
 * score, which is exactly what an unplayed game looks like here, so the answer is already in the
 * pool. Games with no date sort last: a schedule that forgot to say when is still a schedule.
 */
export const buildUpcomingSchedule = (
  forTeamId: string,
  rows: ScoutRankingRow[],
  games: ScoutGame[],
  teams: ScoutTeam[],
  /** Today, as "2026-09-16". Anything before it has been played, whatever the score says. */
  today: string
): UpcomingMatchup[] => {
  const forRow = rows.find((row) => row.teamId === forTeamId);
  if (!forRow) return [];
  const rowByTeamId = new Map(rows.map((row) => [row.teamId, row]));
  const nameById = new Map(teams.map((team) => [team.id, team.name]));

  return games
    .filter((game) => {
      if (game.teamAId !== forTeamId && game.teamBId !== forTeamId) return false;
      if (isScoutGamePlayed(game)) return false;
      // A dateless row could be any day, so it is kept; a dated one has to be today or later.
      return !game.date || game.date >= today;
    })
    .map((game): UpcomingMatchup => {
      const opponentId = game.teamAId === forTeamId ? game.teamBId : game.teamAId;
      const opponent = rowByTeamId.get(opponentId);
      const base = {
        gameId: game.id,
        date: game.date ?? "",
        ...(game.startTs ? { startTs: game.startTs } : {}),
        ...(game.event ? { event: game.event } : {}),
        opponentId,
        opponentName: nameById.get(opponentId) ?? "Unknown team",
      };
      if (!opponent) return base;
      const across = notCompared(forRow, opponent);
      const { projectedMargin, winProbA } = predictMatchup(
        forRow.rating,
        opponent.rating,
        forRow.ageLevel ?? opponent.ageLevel,
        matchupErrorsOf(forRow, opponent),
        matchupVarianceOf(forRow, opponent)
      );
      return {
        ...base,
        opponentRank: opponent.rank,
        projectedMargin,
        winProb: winProbA,
        tier: tierFor(winProbA),
        ...(across ? { unconnected: true } : {}),
      };
    })
    .sort(
      (a, b) =>
        (a.date ? 0 : 1) - (b.date ? 0 : 1) ||
        byGameTime(a, b) ||
        a.opponentName.localeCompare(b.opponentName)
    );
};

/**
 * The outside results alone. Kept as its own export because that is all the rating path wants, and
 * because every test written against the old name still describes exactly what it does.
 */
export const externalResultsForSeason = (
  seasonId: string,
  ageGroups: AgeGroup[],
  teams: ScoutTeam[],
  games: ScoutGame[],
  leagueTeams: LeagueTeamLink[],
  seasonFixtures: LeagueFixture[]
): ScoutBridgeResult[] =>
  leagueScoutBridge(seasonId, ageGroups, teams, games, leagueTeams, seasonFixtures).results;

/**
 * `copy` holding `row` as its club's own copy of the game, claimed (`claimFiledRows`): `row` is a
 * club's own row, on side A as its schedule filed it, against a team it named that is not the club
 * `copy` came off — a stand-in, or a pulled club whose own schedules never listed it. `copy` is that
 * other club's own row, the named club on its side B. The row goes on record with the team it was
 * filed against, so it can go back there, and its score beside `copy`'s own (`withSideBReport`).
 */
export const claimInto = (
  copy: ScoutGame,
  row: ScoutGame,
  filedAgainst: string,
  filedLevel: number | undefined
): ScoutGame => {
  const asCopy: ScoutGame = { ...row, teamBId: copy.teamAId };
  const marked = withFiledMark(withSchedulesOf(copy, asCopy), row.id, filedAgainst, filedLevel);
  return withSideBReport(marked, asCopy) ?? marked;
};

/** `game` with its record of the row `rowId` marked as filed against `filedAgainst` by name. */
export const withFiledMark = (
  game: ScoutGame,
  rowId: string,
  filedAgainst: string,
  filedLevel: number | undefined
): ScoutGame => {
  const claim = { filedAgainst, ...(filedLevel === undefined ? {} : { filedLevel }) };
  return {
    ...game,
    alsoRows: (game.alsoRows ?? []).map((record) =>
      gcRowId(record.teamId, record.gameId) === rowId ? { ...record, ...claim } : record
    ),
  };
};

/**
 * `holder` without the claimed row `record`, and without its schedule on record where no other row
 * of that schedule is: what the regroup after reads the game as (`collapseSameGames`), which takes
 * back the score the row lent it.
 */
export const releaseClaim = (holder: ScoutGame, record: FoldedRow): ScoutGame => {
  const alsoRows = (holder.alsoRows ?? []).filter(
    (entry) => entry.teamId !== record.teamId || entry.gameId !== record.gameId
  );
  const named = alsoRows.some((entry) => entry.teamId === record.teamId);
  const alsoFrom = named
    ? holder.alsoFrom
    : (holder.alsoFrom ?? []).filter((schedule) => schedule !== record.teamId);
  const { alsoRows: _rows, alsoFrom: _from, ...rest } = holder;
  return {
    ...rest,
    ...(alsoRows.length > 0 ? { alsoRows } : {}),
    ...(alsoFrom && alsoFrom.length > 0 ? { alsoFrom } : {}),
  };
};

/** The page a row stood back up is filed under, for a caller outside the regroup (`ownPageOf`). */
export const ownPageFor = (ageGroups: AgeGroup[]): ((row: ScoutGame) => ScoutGame) =>
  ownPageOf(ageGroups, indexGroups(ageGroups));

/**
 * `game` with every claim it holds (`FoldedRow.filedAgainst`) filed against `to(team)` instead, and
 * the club the owner said each of its rows faced (`namedByAvatar`, its own row's and the folded
 * rows') too: a team folded into another takes the rows claimed from it along, and what named it.
 * The same game when nothing moves.
 */
export const withFiledRepointed = (game: ScoutGame, to: (teamId: string) => string): ScoutGame => {
  // The club the owner said the row faced goes where the club goes (`ScoutGame.namedByAvatar`), and so
  // does the stand-in a namesake join would put the game's own row back against
  // (`ScoutGame.joinedFrom`).
  const marked = game.namedByAvatar === undefined ? undefined : to(game.namedByAvatar);
  const joinedFrom = game.joinedFrom === undefined ? undefined : to(game.joinedFrom);
  const withMarks =
    marked === game.namedByAvatar && joinedFrom === game.joinedFrom
      ? game
      : {
          ...game,
          ...(marked ? { namedByAvatar: marked } : {}),
          ...(joinedFrom ? { joinedFrom } : {}),
        };
  if (
    !withMarks.alsoRows?.some(
      (record) => record.filedAgainst !== undefined || record.namedByAvatar !== undefined
    )
  ) {
    return withMarks;
  }
  let changed = false;
  const alsoRows = withMarks.alsoRows.map((record) => {
    // And so does the club the owner said a folded row faced (`FoldedRow.namedByAvatar`).
    const named = record.namedByAvatar === undefined ? undefined : to(record.namedByAvatar);
    const filed = record.filedAgainst === undefined ? undefined : to(record.filedAgainst);
    if (named === record.namedByAvatar && filed === record.filedAgainst) return record;
    changed = true;
    return {
      ...record,
      ...(named === undefined ? {} : { namedByAvatar: named }),
      ...(filed === undefined ? {} : { filedAgainst: filed }),
    };
  });
  return changed ? { ...withMarks, alsoRows } : withMarks;
};

/**
 * Every team a claimed row was filed against (`FoldedRow.filedAgainst`), and every stand-in a game
 * a namesake join made would put its own row back against (`ScoutGame.joinedFrom`). A stand-in with
 * no game of its own left is still the team such a row goes back to, so it stays in the roster while
 * one does.
 */
export const filedTeamIds = (games: readonly ScoutGame[]): Set<string> => {
  const ids = new Set<string>();
  games.forEach((game) => {
    if (game.joinedFrom !== undefined) ids.add(game.joinedFrom);
    game.alsoRows?.forEach((record) => {
      if (record.filedAgainst !== undefined) ids.add(record.filedAgainst);
    });
  });
  return ids;
};

/** The clubs other than `teamId` already under the name `key`, in the roster's order. */
const namesakesOf = (teamId: string, key: string, teams: readonly ScoutTeam[]): ScoutTeam[] =>
  teams.filter((team) => team.id !== teamId && teamNameKey(team.name) === key);

/**
 * How many of the pages `teamId` plays on each of `namesakes` plays on too, by the namesake's id:
 * a page being one a game of the club's is filed on, or one a GameChanger team of its is.
 */
const pagesSharedWith = (
  teamId: string,
  namesakes: readonly ScoutTeam[],
  teams: readonly ScoutTeam[],
  games: readonly ScoutGame[]
): Map<string, number> => {
  const wanted = new Set([teamId, ...namesakes.map((team) => team.id)]);
  const pages = new Map<string, Set<string>>();
  const onPage = (id: string, page: string | undefined) => {
    if (!page || !wanted.has(id)) return;
    const held = pages.get(id) ?? new Set<string>();
    held.add(page);
    pages.set(id, held);
  };
  games.forEach((game) => {
    onPage(game.teamAId, game.ageGroupId);
    onPage(game.teamBId, game.ageGroupId);
  });
  teams.forEach((team) => team.gcTeams?.forEach((link) => onPage(team.id, link.ageGroupId)));
  const own = pages.get(teamId) ?? new Set<string>();
  return new Map(
    namesakes.map((team) => [
      team.id,
      [...(pages.get(team.id) ?? [])].filter((page) => own.has(page)).length,
    ])
  );
};

/**
 * The club a team renamed to `key` is folded into: the one already under that name, and where
 * several are, the one this team shares a page with.
 *
 * A name is not one club on a nationwide roster, where a stored name has its age taken off: there
 * is a Tigers in Texas at 12U and a Tigers in Ohio at 10U. The first of them in the roster was
 * taken, whichever it was, so a stand-in "Tigres" holding one 10U Ohio game, renamed to "Tigers"
 * with the Ohio 10U club on the very page, was folded into the Texas 12U club: the game counted
 * for a club that never played it, and moved that club's rating and its opponents'. So among
 * namesakes the one playing on the most pages this team plays on is taken, a pulled club before a
 * stand-in where they tie; and only where none shares a page is it the first, as it was.
 *
 * That is one club only where one namesake shares a page. Where several do, or none does, it is a
 * guess, and the page asks which is meant before it folds (`renameChoices`).
 */
const namesakeToFoldInto = (
  teamId: string,
  key: string,
  teams: readonly ScoutTeam[],
  games: readonly ScoutGame[]
): ScoutTeam | undefined => {
  const namesakes = namesakesOf(teamId, key, teams);
  if (namesakes.length <= 1) return namesakes[0];
  const shared = pagesSharedWith(teamId, namesakes, teams, games);
  let best: ScoutTeam | undefined;
  let bestShared = 0;
  namesakes.forEach((team) => {
    const count = shared.get(team.id) ?? 0;
    const pulledOverStandIn =
      count === bestShared && Boolean(team.gcTeams?.length) && !best?.gcTeams?.length;
    if (count > bestShared || (count > 0 && pulledOverStandIn)) {
      best = team;
      bestShared = count;
    }
  });
  return best ?? namesakes[0];
};

/**
 * The clubs a team renamed to `nextName` could be meant to fold into, where the name does not
 * say which: likeliest first. None where the name is free or one club's, and none where exactly
 * one of its holders shares a page with the team, which is the club `renameScoutTeam` takes and
 * the question before the merge names.
 *
 * Two namesakes on the team's own page is the case the page rule cannot settle: two clubs called
 * Tigers at 10U, in Ohio and in Kentucky, both on the page the stand-in "Tigres" played on. The
 * one sharing the most pages was taken, a pulled club before a stand-in and otherwise whichever
 * the roster held first, and the question named that one alone, so the owner was asked to approve
 * a choice with nothing to say there had been one. Where none shares a page the first in the
 * roster was taken the same way. Both are asked now: the holders sharing a page where any do,
 * every holder where none does, in the order the rule would have taken them.
 */
export const renameChoices = (
  teamId: string,
  nextName: string,
  teams: readonly ScoutTeam[],
  games: readonly ScoutGame[]
): ScoutTeam[] => {
  const display = cleanTeamName(nextName).trim();
  if (!display) return [];
  const namesakes = namesakesOf(teamId, teamNameKey(display), teams);
  if (namesakes.length <= 1) return [];
  const shared = pagesSharedWith(teamId, namesakes, teams, games);
  const sharing = namesakes.filter((team) => (shared.get(team.id) ?? 0) > 0);
  if (sharing.length === 1) return [];
  const pulled = (team: ScoutTeam) => (team.gcTeams?.length ? 1 : 0);
  // A stable sort, so clubs level on both keep the roster's order.
  return [...(sharing.length > 1 ? sharing : namesakes)].sort(
    (a, b) => (shared.get(b.id) ?? 0) - (shared.get(a.id) ?? 0) || pulled(b) - pulled(a)
  );
};

/** A club a rename could mean, as the page lists it to be picked (`renameChoiceRows`). */
export type RenameChoice = { id: string; name: string; detail: string };

/**
 * `choices` as the page lists them: each club's name, and what tells it from another of the name.
 * Where it is from, the pages it plays on, how many games it has, and whether it was pulled from
 * GameChanger or is known only by the name, since two clubs of one name on one page differ in
 * little else.
 */
export const renameChoiceRows = (
  choices: readonly ScoutTeam[],
  games: readonly ScoutGame[],
  ageGroups: readonly AgeGroup[]
): RenameChoice[] => {
  const wanted = new Set(choices.map((team) => team.id));
  const played = new Map<string, number>();
  const pages = new Map<string, Set<string>>();
  const note = (id: string, page: string | undefined, counts: boolean) => {
    if (!wanted.has(id)) return;
    if (counts) played.set(id, (played.get(id) ?? 0) + 1);
    if (!page) return;
    const held = pages.get(id) ?? new Set<string>();
    held.add(page);
    pages.set(id, held);
  };
  games.forEach((game) => {
    note(game.teamAId, game.ageGroupId, true);
    // A club's game against its own name is one game.
    if (game.teamBId !== game.teamAId) note(game.teamBId, game.ageGroupId, true);
  });
  choices.forEach((team) => team.gcTeams?.forEach((link) => note(team.id, link.ageGroupId, false)));
  return choices.map((team) => {
    const on = pages.get(team.id);
    const count = played.get(team.id) ?? 0;
    return {
      id: team.id,
      name: team.name,
      detail: [
        [team.city, team.state].filter(Boolean).join(", "),
        ageGroups
          .filter((group) => on?.has(group.id))
          .map((group) => group.name)
          .join(", "),
        `${count} game${count === 1 ? "" : "s"}`,
        team.gcTeams?.length ? "pulled from GameChanger" : "known by name only",
      ]
        .filter(Boolean)
        .join(" · "),
    };
  });
};

/**
 * Renames a team, merging it into an existing one when the new name is already taken.
 *
 * The merge is the point. A schedule that listed an opponent as "TBD", or a name typed two ways,
 * becomes a second team holding a few games that belong to a real one. Renaming it onto that real
 * name is how those games get routed home, so this repoints them rather than refusing the name.
 *
 * A game between the two teams being merged would become a team playing itself, which is not a
 * result; those are dropped rather than kept as a nonsense row.
 *
 * `intoId` is the holder of the name the person picked where several hold it (`renameChoices`);
 * without one the club is the page rule's (`namesakeToFoldInto`). A pick that no longer holds the
 * name changes nothing, and `stalePick` says so: the roster moved under the question (a pull
 * renamed the club, or folded it away), and the page rule's club is not the one that was picked.
 * It used to be folded into all the same.
 */
export const renameScoutTeam = (
  teamId: string,
  nextName: string,
  teams: ScoutTeam[],
  games: ScoutGame[],
  ageGroups: AgeGroup[],
  intoId?: string
): {
  teams: ScoutTeam[];
  games: ScoutGame[];
  mergedInto: ScoutTeam | null;
  droppedGames: number;
  collapsedGames: number;
  stalePick?: true;
} => {
  const display = cleanTeamName(nextName).trim();
  if (!display) return { teams, games, mergedInto: null, droppedGames: 0, collapsedGames: 0 };

  const key = teamNameKey(display);
  const picked =
    intoId === undefined
      ? undefined
      : namesakesOf(teamId, key, teams).find((team) => team.id === intoId);
  if (intoId !== undefined && !picked)
    return { teams, games, mergedInto: null, droppedGames: 0, collapsedGames: 0, stalePick: true };
  const target = picked ?? namesakeToFoldInto(teamId, key, teams, games);

  if (!target) {
    return {
      teams: teams.map((team) => (team.id === teamId ? { ...team, name: display } : team)),
      games,
      mergedInto: null,
      droppedGames: 0,
      collapsedGames: 0,
    };
  }

  const merged = mergeScoutTeams(teamId, target.id, teams, games, ageGroups);
  return { ...merged, mergedInto: target };
};

/**
 * Folds one team into another, keeping the survivor's id. This is the manual override behind
 * every identity decision the app cannot make on its own: pairing a Fall GameChanger id with the
 * Spring one when the names differ, sending a name-only placeholder's games to the team it turned
 * out to be, or undoing a wrong match by merging the pieces back together.
 *
 * Games are repointed at the survivor; a game between the two (a team playing itself once merged)
 * is not a result and is dropped. Two rows that were each half's copy of one game — both ids
 * filed the same fixture, which is usually what proved them one squad — are one row afterwards
 * (`collapseSameGames`). GameChanger links are unioned by id, since both halves may have been
 * pulled — that union is exactly what "the same squad across seasons" means here. Blank name,
 * state and city on the survivor are filled from the team folded in; anything the survivor
 * already has stands, because the user chose which one survives.
 */
export const mergeScoutTeams = (
  fromId: string,
  intoId: string,
  teams: ScoutTeam[],
  games: ScoutGame[],
  ageGroups: AgeGroup[]
): { teams: ScoutTeam[]; games: ScoutGame[]; droppedGames: number; collapsedGames: number } => {
  const removed = teams.find((team) => team.id === fromId);
  const survivor = teams.find((team) => team.id === intoId);
  if (!removed || !survivor || fromId === intoId) {
    return { teams, games, droppedGames: 0, collapsedGames: 0 };
  }

  /*
   * A team known only by a name — a stand-in, a slot, one made by hand — folded into a pulled club
   * is the user saying who played those games, which is an identity, where the name was a guess: its
   * rows name the club from here on (`ScoutGame.namedByAvatar`), and no tidy rule moves one of those
   * on a name. Folded with no mark,
   * a row went back to a stand-in at the next tidy wherever the club's own schedule had no game that
   * day (`resettleOffLevel`), as the two stand-ins of "513 Force - Bouley" folded into the pulled
   * club on the pool of 29 September 2026 did.
   */
  const identifies = !removed.gcTeams?.length && Boolean(survivor.gcTeams?.length);
  /*
   * And it says who each namer means by the name, which that namer's next game will be typed under
   * again: each such row's schedule and the name it typed are kept on the club (`ScoutTeam.namedAs`),
   * for the import and the tidy to read that schedule's later rows of the name by
   * (`answeredNamesakes`). Kept only on the rows, the next week's game of the name went to a new
   * stand-in, and the owner had to answer again (the sweep of 30 October 2026). Not for a slot,
   * whose name is anybody's.
   */
  const answers: NamedAs[] = [];
  const standInKey = teamNameKey(removed.name);
  const repointed: ScoutGame[] = [];
  let droppedGames = 0;
  games.forEach((game) => {
    const teamAId = game.teamAId === fromId ? intoId : game.teamAId;
    const teamBId = game.teamBId === fromId ? intoId : game.teamBId;
    /*
     * Only a game between the two: a game a team already played against itself — an intrasquad
     * scrimmage a schedule lists under its own name, 160 of them in the pool of 26 September 2026 —
     * is not this merge's to take, and dropping it here told the user every fold would lose 160
     * games "between the two".
     */
    if (teamAId === teamBId && game.teamAId !== game.teamBId) {
      droppedGames += 1;
      return;
    }
    const moved =
      teamAId === game.teamAId && teamBId === game.teamBId ? game : { ...game, teamAId, teamBId };
    if (identifies && !removed.placeholder) {
      answers.push(...answersNaming(game, fromId, standInKey));
    }
    const named = identifies ? namingSurvivor(game, moved, fromId, intoId) : moved;
    // A row claimed from the team folded away was filed against the survivor.
    repointed.push(withFiledRepointed(named, (id) => (id === fromId ? intoId : id)));
  });

  const linkedIds = new Set((survivor.gcTeams ?? []).map((link) => link.teamId));
  const gcTeams = [
    ...(survivor.gcTeams ?? []),
    ...(removed.gcTeams ?? []).filter((link) => !linkedIds.has(link.teamId)),
  ];
  const fillName = !survivor.name.trim() && removed.name.trim();
  // A state the owner cleared stays clear (`ScoutTeam.stateCleared`).
  const fillState = !survivor.state && !survivor.stateCleared && removed.state;
  const fillCity = !survivor.city && removed.city;
  // "Our team" is a fact about the club, so it survives whichever half carried it.
  const fillMine = !survivor.isMine && removed.isMine;
  const linksChanged = gcTeams.length !== (survivor.gcTeams?.length ?? 0);
  // Both clubs' answers go with the club that stays, as their links do, and the fold's own.
  const joined = joinNamedAs([survivor.namedAs, removed.namedAs, answers]);
  const answersChanged = !sameNamedAs(joined, survivor.namedAs);
  const namedAs = answersChanged ? joined : survivor.namedAs;
  /*
   * A club with a GameChanger id of its own is a club somebody pulled, whichever of the two the
   * id came with, so the marks of a team known only by a name come off the one that stays. They
   * are a reading of a name, and are taken off wherever a link is put on (`withLink`); here a link
   * arrived by a fold and they stayed. Renaming a pulled club to the name a stand-in already held
   * folds the club into the stand-in: the stand-in stayed, with the club's id and schedule and its
   * own `nameOnly`, and so left every board, still in the fit, until that id was next pulled.
   */
  const vouched = gcTeams.length > 0;
  const unmarked = vouched && Boolean(survivor.nameOnly || survivor.placeholder);
  const changed =
    fillName || fillState || fillCity || fillMine || linksChanged || answersChanged || unmarked;

  const { namedAs: _held, ...named } = survivor;
  const { nameOnly: _guess, placeholder: _slot, ...clubbed } = named;
  const unnamed: ScoutTeam = vouched ? clubbed : named;
  const merged: ScoutTeam = changed
    ? {
        ...unnamed,
        ...(fillName ? { name: removed.name } : {}),
        ...(fillState ? { state: removed.state } : {}),
        ...(fillCity ? { city: removed.city } : {}),
        ...(fillMine ? { isMine: true } : {}),
        ...(gcTeams.length ? { gcTeams } : {}),
        ...(namedAs?.length ? { namedAs } : {}),
      }
    : survivor;

  const collapsed = collapseSameGames(repointed, ageGroups, intoId);
  return {
    teams: teams.flatMap((team) =>
      team.id === fromId ? [] : team.id === intoId ? [merged] : [team]
    ),
    games: settledOnMerge(removed, intoId, games, collapsed.games),
    droppedGames,
    collapsedGames: collapsed.collapsed,
  };
};

/**
 * `moved`, the game `before` repointed off the stand-in `fromId`, with each row of it that named
 * the stand-in marked as naming `intoId` (`ScoutGame.namedByAvatar`, `FoldedRow.namedByAvatar`):
 * the row the game stands on where the stand-in was a side, and each folded row that faced it. The
 * same game when neither did.
 */
const namingSurvivor = (
  before: ScoutGame,
  moved: ScoutGame,
  fromId: string,
  intoId: string
): ScoutGame => {
  const stands =
    before.source !== undefined && (before.teamAId === fromId || before.teamBId === fromId);
  const faced = (record: FoldedRow) =>
    (record.onSideB ? before.teamAId : before.teamBId) === fromId;
  const alsoRows = moved.alsoRows?.some(faced)
    ? moved.alsoRows.map((record) =>
        faced(record) ? { ...record, namedByAvatar: intoId } : record
      )
    : undefined;
  if (!stands && !alsoRows) return moved;
  return {
    ...moved,
    ...(stands ? { namedByAvatar: intoId } : {}),
    ...(alsoRows ? { alsoRows } : {}),
  };
};

/**
 * What each row of `before` that `namingSurvivor` marks wrote for the stand-in `fromId`: its
 * schedule, and the name it typed (`typedAs`), or the stand-in's own, `standInKey`, for a row that
 * has kept none.
 */
const answersNaming = (before: ScoutGame, fromId: string, standInKey: string): NamedAs[] => {
  const answers: NamedAs[] = [];
  if (before.source !== undefined && (before.teamAId === fromId || before.teamBId === fromId)) {
    answers.push({ schedule: before.source.teamId, name: before.typedAs ?? standInKey });
  }
  before.alsoRows?.forEach((record) => {
    if ((record.onSideB ? before.teamAId : before.teamBId) === fromId) {
      answers.push({ schedule: record.teamId, name: record.typedAs ?? standInKey });
    }
  });
  return answers;
};

/**
 * `merged` with every row filed by name against the stand-in `removed`, which the merge folded into
 * a copy of `intoId`'s, kept as a claim settled on `intoId` (`isSettledClaim`). Folded with no mark,
 * the row read as one a schedule filed against nobody the pool knew, and the club's next pull made
 * the merged-away name again and claimed the row from it (`filedMarkFor`), undoing the merge.
 */
const settledOnMerge = (
  removed: ScoutTeam,
  intoId: string,
  before: ScoutGame[],
  merged: ScoutGame[]
): ScoutGame[] => {
  if (!(removed.placeholder || removed.nameOnly) || removed.gcTeams?.length) return merged;
  /** Each row filed against the stand-in, and the level its name gave. */
  const named = new Map<string, number | undefined>();
  before.forEach((game) => {
    if (game.source && (game.teamAId === removed.id || game.teamBId === removed.id)) {
      named.set(
        gcRowId(game.source.teamId, game.source.gameId),
        game.teamBId === removed.id ? game.ageLevelB : game.ageLevelA
      );
    }
    game.alsoRows?.forEach((record) => {
      if (record.filedAgainst !== undefined) return;
      const row = rowOfRecord(game, record);
      if (row.teamBId === removed.id) named.set(row.id, row.ageLevelB);
    });
  });
  if (named.size === 0) return merged;
  return merged.map((game) =>
    (game.alsoRows ?? []).reduce((next, record) => {
      const rowId = gcRowId(record.teamId, record.gameId);
      const faces = record.onSideB ? game.teamAId : game.teamBId;
      if (record.filedAgainst !== undefined || !named.has(rowId) || faces !== intoId) return next;
      return withFiledMark(next, rowId, intoId, named.get(rowId));
    }, game)
  );
};

/**
 * Removes one GameChanger link from a team. The games that link brought in stay: they happened,
 * and they still belong to this team as far as the user has said. Unlinking is how a wrong pairing
 * is taken apart (the id can then be pulled again onto a team of its own), so the last link coming
 * off leaves a plain name-only team rather than one holding an empty list.
 */
export const unlinkGcTeam = (teamId: string, gcTeamId: string, teams: ScoutTeam[]): ScoutTeam[] =>
  teams.map((team) => {
    if (team.id !== teamId || !team.gcTeams?.some((link) => link.teamId === gcTeamId)) return team;
    const remaining = team.gcTeams.filter((link) => link.teamId !== gcTeamId);
    const next: ScoutTeam = { ...team, gcTeams: remaining };
    if (!remaining.length) delete next.gcTeams;
    return next;
  });

/**
 * Every GameChanger id the pool has already been pulled by.
 *
 * A team list grows rather than changes: a few dozen clubs are added to an export of several
 * thousand, and fetching the whole file again to find them costs the same minutes as the first
 * run did. What is already here is exactly what carries one of these ids, so this is what the
 * import panel subtracts to leave the teams it has never seen.
 */
export const pulledGcTeamIds = (teams: readonly ScoutTeam[]): Set<string> => {
  const ids = new Set<string>();
  teams.forEach((team) => (team.gcTeams ?? []).forEach((link) => ids.add(link.teamId)));
  return ids;
};

/** Every game this team has, newest first by day and start (`byGameTimeNewest`), across every age group. */
export const gamesForTeam = (teamId: string, games: ScoutGame[]): ScoutGame[] =>
  games
    .filter((game) => game.teamAId === teamId || game.teamBId === teamId)
    .slice()
    .sort(byGameTimeNewest);
