import { OWED_OPPONENT, owedGames, rankOptionsFromSettings, rankTeams, withScore } from "./sim";
import { remainingGamesFor } from "./magicPlain";
import { cutoffSearch, type CutoffSearch } from "./magicQuick";
import { RUN_SCORE_CAP, type Matchup, type Settings, type Team } from "./types";

export type MagicResult = {
  type: "magic" | "elimination" | "clinched" | "impossible";
  ownWinsNeeded: number;
  opponentLossesNeeded: number;
  description: string;
  /**
   * The answer comes down to a tie on points that only the tiebreakers settle: the wins that
   * guarantee at least a share of the last spot, or the losses after which only a won tiebreak
   * keeps the team in. Not a clinch and not an elimination.
   */
  tiebreak?: boolean;
};

/**
 * The games left to search, and so the ones counted against the limits the page asks the search
 * within: the schedule's, then the ones each team still owes beyond it under the games-per-team
 * setting (`owedGames`), against a stand-in that is never ranked (`rankOfTeam` counts only
 * `teams`), so each can go either way, as the Standings' status reads them. Read once, by each
 * answer below that is asked from outside; the search inside takes the list it is given, since a
 * result booked onto a record without its games count (`after`) would read as one more game owed.
 */
export const withOwedGames = (
  teams: Team[],
  remaining: Matchup[],
  settings: Settings
): Matchup[] => [...remaining, ...owedGames(teams, remaining, settings)];

/**
 * The fewest wins, and losses on top, that put the team in whatever else happens. `holds` is the
 * league's search (`cutoffSearch`), which remembers what it has found: the questions here, and
 * those `findElimination` asks of the same one, are answered from one walk of the games left.
 */
const findMagic = (
  holds: CutoffSearch,
  myRemaining: number,
  tiesAhead: boolean
): "clinched" | { wins: number; losses: number } | null => {
  if (holds(0, 0, "all", tiesAhead)) return "clinched";
  for (let wins = 0; wins <= myRemaining; wins += 1) {
    for (let losses = 0; losses <= myRemaining; losses += 1) {
      if (holds(wins, losses, "all", tiesAhead)) return { wins, losses };
    }
  }
  return null;
};

/** The fewest more losses after which no result puts the team in. */
const findElimination = (
  holds: CutoffSearch,
  myRemaining: number,
  tiesAhead: boolean
): number | null => {
  for (let losses = 0; losses <= myRemaining; losses += 1) {
    if (!holds(0, losses, "any", tiesAhead)) return losses;
  }
  return null;
};

const winsWord = (wins: number) => `${wins} more win${wins === 1 ? "" : "s"}`;

export const magicForGold = (
  teamId: string,
  teams: Team[],
  remaining: Matchup[],
  cutoff: number,
  settings: Settings
): MagicResult => {
  const me = teams.find((t) => t.id === teamId);
  if (!me)
    return {
      type: "impossible",
      ownWinsNeeded: 0,
      opponentLossesNeeded: 0,
      description: "Unknown team.",
    };

  const effectiveSettings = { ...settings, goldCutoff: cutoff };
  const games = withOwedGames(teams, remaining, settings);

  // A clinch is a claim about every tie going against the team: nothing else makes it one.
  const holds = cutoffSearch(teamId, teams, games, effectiveSettings);
  const myRemaining = remainingGamesFor(teamId, games).length;
  const sure = findMagic(holds, myRemaining, true);
  if (sure === "clinched") {
    return {
      type: "clinched",
      ownWinsNeeded: 0,
      opponentLossesNeeded: 0,
      description: "Already clinched.",
    };
  }
  if (sure) {
    return {
      type: "magic",
      ownWinsNeeded: sure.wins,
      opponentLossesNeeded: sure.losses,
      description:
        sure.losses === 0
          ? `${winsWord(sure.wins)} clinches a Gold Bracket spot.`
          : `${sure.wins} win${sure.wins === 1 ? "" : "s"}, even with ${sure.losses} more loss${sure.losses === 1 ? "" : "es"}, still clinches a Gold Bracket spot.`,
    };
  }

  // Short of that, what the team can guarantee is a share of the last spot, and no more.
  const share = findMagic(holds, myRemaining, false);
  if (share === "clinched") {
    return {
      type: "magic",
      ownWinsNeeded: 0,
      opponentLossesNeeded: 0,
      tiebreak: true,
      description: "Level for the last Gold Bracket spot at worst; the tiebreakers decide.",
    };
  }
  if (share) {
    return {
      type: "magic",
      ownWinsNeeded: share.wins,
      opponentLossesNeeded: share.losses,
      tiebreak: true,
      description: `${winsWord(share.wins)} guarantee${share.wins === 1 ? "s" : ""} at least a share of the last Gold Bracket spot; the tiebreakers decide.`,
    };
  }

  return {
    type: "impossible",
    ownWinsNeeded: 0,
    opponentLossesNeeded: 0,
    description: `Cannot mathematically clinch a Gold Bracket spot.`,
  };
};

export const eliminationNumberForGold = (
  teamId: string,
  teams: Team[],
  remaining: Matchup[],
  cutoff: number,
  settings: Settings
): MagicResult => {
  const me = teams.find((t) => t.id === teamId);
  if (!me) {
    return {
      type: "impossible",
      ownWinsNeeded: 0,
      opponentLossesNeeded: 0,
      description: "Unknown team.",
    };
  }

  const effectiveSettings = { ...settings, goldCutoff: cutoff };
  const games = withOwedGames(teams, remaining, settings);

  // Eliminated is a claim about every tie going the team's way, and still falling short.
  const holds = cutoffSearch(teamId, teams, games, effectiveSettings);
  const myRemaining = remainingGamesFor(teamId, games).length;
  const out = findElimination(holds, myRemaining, false);
  if (out !== null) {
    return {
      type: "elimination",
      ownWinsNeeded: 0,
      opponentLossesNeeded: out,
      description:
        out === 0
          ? `Already eliminated from the Gold Bracket.`
          : `${out} more loss${out === 1 ? "" : "es"} would eliminate the team from the Gold Bracket.`,
    };
  }

  // Short of that, the losses after which only a tie won on the tiebreakers keeps the team in.
  const onTheBreak = findElimination(holds, myRemaining, true);
  if (onTheBreak !== null) {
    return {
      type: "elimination",
      ownWinsNeeded: 0,
      opponentLossesNeeded: onTheBreak,
      tiebreak: true,
      description:
        onTheBreak === 0
          ? "Only a won tiebreak can still put the team in the Gold Bracket."
          : `After ${onTheBreak} more loss${onTheBreak === 1 ? "" : "es"}, only a won tiebreak keeps the team in the Gold Bracket.`,
    };
  }

  /*
   * No number of its own losses settles it. That is not the same as being safe: the search above
   * asks only whether the team's own losses can shut it out, and a team that loses every game left
   * can still be passed by others' wins. Safe is in at the cut in every branch where it loses out,
   * with every tie counted against it; anything short of that is out of its own hands.
   */
  const safe = holds(0, myRemaining, "all", true);
  return {
    type: "magic",
    ownWinsNeeded: 0,
    opponentLossesNeeded: 0,
    description: safe
      ? `Cannot be eliminated from the Gold Bracket this season.`
      : "Its own losses cannot eliminate it, but other results still can.",
  };
};

/**
 * A result the followed team cannot reach the cut without (`neededResults`): `side` must not lose
 * to `against`. A tie is enough where `orTie`; otherwise `side` has to win.
 */
export type NeededResult = {
  gameId: string;
  date: string;
  side: string;
  against: string;
  orTie: boolean;
  /**
   * Where the result is needed in games a team owes beyond the schedule (`owedGames`), against
   * `OWED_OPPONENT`, how many of them: every one the team owes, since they are all against the same
   * stand-in, so one is needed exactly when the rest are.
   */
  owed?: number;
};

/** In a game owed beyond the schedule (`owedGames`), the team that owes it; null in any other. */
const owing = (game: Matchup): string | null =>
  game.away === OWED_OPPONENT ? game.home : game.home === OWED_OPPONENT ? game.away : null;

/**
 * The league after one game has gone a given way: only the records move. Asked only with games
 * still to come after it, where the search reads points and losses and never the table's ranks.
 */
const after = (teams: Team[], game: Matchup, winnerId: string | null): Team[] =>
  teams.map((team) => {
    if (team.id !== game.away && team.id !== game.home) return team;
    if (winnerId === null) return { ...team, t: team.t + 1 };
    return team.id === winnerId ? { ...team, w: team.w + 1 } : { ...team, l: team.l + 1 };
  });

/**
 * Whether the team can finish inside the cut once the season's last game goes a given way, and
 * whether it is sure to: the game booked at every score that result allows, up to the most runs a
 * side is ever credited (`RUN_SCORE_CAP`), and the table ranked as the standings rank it.
 *
 * With the last game decided the table is complete but for that game's score, and the score is
 * what the tiebreakers after head-to-head read: run differential as capped, runs allowed, runs
 * scored. Ranking the table with them as they stood before the game told a team it needed a result
 * it could reach the cut without; leaving every level finish to go its way dropped needs a
 * head-to-head record the game cannot change makes real. Trying the scores answers both, and costs
 * little: about 14 ms for one team on a fourteen-team table (measured in Node, ties worth half),
 * against the 245 ms the search takes at worst with ten games left.
 */
const lastGameChances = (
  teamId: string,
  teams: Team[],
  game: Matchup,
  winnerId: string | null,
  cutoff: number,
  settings: Settings
): { possible: boolean; sure: boolean } => {
  const options = rankOptionsFromSettings(settings);
  /*
   * `withScore` books the one game as the simulator does, which is exact for points, losses and
   * the tiebreakers up to run differential and head-to-head, but not for the rating the standings
   * fall back on last: `calculateTeams` recomputes strength of schedule and the contact bonus
   * across the whole league once a real result is in, and booking the one game here does not. So a
   * place that comes down to that rating, or to the id after it, is not to be trusted. The team's
   * `tpi` is set to the far end of the range to read the place both ways: with it ahead on any
   * such tie, for whether the team *can* get in, and behind, for whether it is in *whatever
   * happens*. Where the place is settled before the rating — which is almost always — the two
   * agree and this is the plain ranking. Resolving the fallback in the team's favour for "can"
   * keeps a result from being called needed on a rating that would be recomputed; resolving it
   * against the team for "sure" keeps one from being called safe on the same.
   */
  const placeWith = (booked: Team[], tpi: number): number =>
    rankTeams(
      booked.map((team) => (team.id === teamId ? { ...team, tpi } : team)),
      options
    ).findIndex((team) => team.id === teamId) + 1;
  let possible = false;
  let sure = true;
  for (let high = 0; high <= RUN_SCORE_CAP; high += 1) {
    const lows = winnerId === null ? [high] : Array.from({ length: high }, (_, low) => low);
    for (const low of lows) {
      const [awayRuns, homeRuns] = winnerId === game.home ? [low, high] : [high, low];
      const booked = withScore(teams, game, awayRuns, homeRuns, settings);
      if (placeWith(booked, Number.POSITIVE_INFINITY) <= cutoff) possible = true;
      if (placeWith(booked, Number.NEGATIVE_INFINITY) > cutoff) sure = false;
      if (possible && !sure) return { possible, sure };
    }
  }
  return { possible, sure };
};

/**
 * `neededResults` with one game left, read off every way it can end (`lastGameChances`). Whether
 * the team can get in at all, and whether it is in whatever happens, come from the same answers as
 * each result's, so a side is never needed to win alongside the side it plays.
 */
const lastGameNeeds = (
  teamId: string,
  teams: Team[],
  game: Matchup,
  cutoff: number,
  settings: Settings
): NeededResult[] | null => {
  // Either side winning, or level: the game can end so whatever a tie is worth.
  const ways = [game.away, game.home, null].map((winnerId) => ({
    winnerId,
    ...lastGameChances(teamId, teams, game, winnerId, cutoff, settings),
  }));
  if (!ways.some((way) => way.possible) || ways.every((way) => way.sure)) return null;
  const possible = (winnerId: string | null) =>
    ways.some((way) => way.winnerId === winnerId && way.possible);
  const orTie = possible(null);
  const owed = owing(game) === null ? {} : { owed: 1 };
  return [
    [game.away, game.home],
    [game.home, game.away],
  ].flatMap(([side, against]) =>
    !side || !against || possible(against)
      ? []
      : [{ gameId: game.id, date: game.date, side, against, orTie, ...owed }]
  );
};

/**
 * The results the team cannot finish inside the cut without, in its own games or in anyone's:
 * those where, with the game going the other way (or tied, where a tie scores), no way the rest
 * can go puts it in, even with every level finish going its way. Null where there is nothing to
 * need: in whatever happens, or out whatever happens.
 *
 * Exact, by the same search as the magic number, run once for each side of each game left, the
 * games owed beyond the schedule among them (`withOwedGames`); so it is asked only as late in the
 * season as the magic number is. With one game left there is no level finish to leave to chance:
 * every score it can end with is ranked (`lastGameNeeds`). So is a last game owed beyond the
 * schedule: asked of the search below, with nothing after it, it read each team's place as it was
 * before the game.
 */
export const neededResults = (
  teamId: string,
  teams: Team[],
  remaining: Matchup[],
  cutoff: number,
  settings: Settings
): NeededResult[] | null => {
  const effective = { ...settings, goldCutoff: cutoff };
  if (!teams.some((team) => team.id === teamId)) return null;
  const games = withOwedGames(teams, remaining, settings);
  const [last, ...more] = games;
  const known = (id: string) => id === OWED_OPPONENT || teams.some((team) => team.id === id);
  if (last && more.length === 0 && known(last.away) && known(last.home))
    return lastGameNeeds(teamId, teams, last, cutoff, settings);
  const holds = cutoffSearch(teamId, teams, games, effective);
  if (!holds(0, 0, "any", false)) return null;
  if (holds(0, 0, "all", true)) return null;
  const needed: NeededResult[] = [];
  const asked = new Set<string>();
  games.forEach((game) => {
    // A team's owed games are all against the one stand-in, so the first answers for every one.
    const owes = owing(game);
    if (owes !== null && asked.has(owes)) return;
    if (owes !== null) asked.add(owes);
    const rest = games.filter((other) => other !== game);
    const stillIn = (winnerId: string | null) =>
      cutoffSearch(teamId, after(teams, game, winnerId), rest, effective)(0, 0, "any", false);
    const tieEnough = stillIn(null);
    [
      [game.away, game.home],
      [game.home, game.away],
    ].forEach(([side, against]) => {
      // Needed where the other side winning leaves no way in.
      if (!side || !against || stillIn(against)) return;
      needed.push({
        gameId: game.id,
        date: game.date,
        side,
        against,
        orTie: tieEnough,
        ...(owes === null ? {} : { owed: games.filter((other) => owing(other) === owes).length }),
      });
    });
  });
  return needed;
};
