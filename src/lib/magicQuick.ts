import { plainCutoff, readsLossesOffPoints, type OutcomeMode } from "./magicPlain";
import type { Matchup, Settings, Team } from "./types";

/*
 * The exact search behind the magic number, made quick.
 *
 * The plain search (`magicPlain.ts`) walks every way the games left can go, three to a game, and
 * the page asks it again for each count of wins and losses it tries: a magic number and an
 * elimination number are some dozens of walks. At the default points that was 0.9 s a team at
 * twelve games left and 10.8 s at the limit of fifteen (the median over two leagues of ten and
 * twelve teams, measured in Node on a busy machine; 18 s at worst), on the thread that draws the
 * page.
 *
 * Every question it is asked is one of two: is there an ending, with the team winning at least so
 * many of its games and losing at least so many, that leaves it out; or one that leaves it in.
 * This answers those directly, and remembers what it found, so the dozens of questions about one
 * team share their work.
 *
 * It takes the team's own results first, as a count: so many won and so many lost. That fixes its
 * points before any game is played, which is what the plain walk lacked, and it turns the rest
 * into a count as well: how many of the others can be got to that many points, or kept short of
 * them. A team already there, or unable to get there, no longer matters, and nor does any game
 * between two such teams. A game between one that matters and one that does not goes whichever
 * way suits the question. Only a game between two teams still in doubt, or between the team and
 * one of them, is tried each way, and the walk stops as soon as the count is settled. The same
 * leagues now take 0.1 ms a team at twelve games left and at fifteen, and 6 ms at worst.
 *
 * Where a tie scores nothing a level finish is settled by losses, read off the points
 * (`LossRange`), and that reading depends on every result, so no game can be waved through. There
 * the count is taken twice, once with every level finish that could go the question's way going
 * its way, and once with every one going against it. Where the two agree that is the answer.
 * Where they differ the plain search is asked, as it always was. So such a league is quick for
 * most teams and as slow as before for the ones level at the cut: 0.1 ms at the median with
 * fifteen games left, where it was 0.9 s, and 1.3 s at worst, where it was 3.1 s.
 *
 * It answers only where points add exactly: a win and a tie worth so many 1,024ths, which every
 * whole and half and quarter is. A win worth 0.3 is left to the plain search, as is a season with
 * no game left and anything else the plain search reads in a way of its own (`quickCutoff`).
 */

/**
 * One league's search, asked as the plain one is: whether the team finishes inside the cut in
 * every ending (`all`) or in some ending (`any`) where it wins at least `requiredOwnWins` of its
 * games left and loses at least `extraForcedLosses`, with every team level with it counted ahead
 * (`tiesAhead`) or none.
 */
export type CutoffSearch = (
  requiredOwnWins: number,
  extraForcedLosses: number,
  mode: OutcomeMode,
  tiesAhead: boolean
) => boolean;

/** What a count answers (`exists`); 0 is kept for "not asked". */
const NO = 1;
const YES = 2;
const OPEN = 3;

/** Points are counted in 1,024ths, so that sums of them are whole numbers and exact. */
const SCALE = 1024;
const MOST = 1_000_000;

const addsExactly = (value: number) =>
  Number.isFinite(value) && value >= 0 && value <= MOST && Number.isInteger(value * SCALE);

const isCount = (value: number) => Number.isInteger(value) && value >= 0 && value <= MOST;

/**
 * The quick search for one team, or null where the plain one has to answer: no game left, where
 * the table's own ranks are read; points that do not add exactly, or are below nothing; a record
 * that is not whole numbers; a team listed twice or not at all; a game with a side missing, or the
 * same side twice, or neither side in the league.
 */
export const quickCutoff = (
  teamId: string,
  teams: Team[],
  remaining: Matchup[],
  settings: Settings
): CutoffSearch | null => {
  const { winPoints, tiePoints, goldCutoff } = settings;
  if (remaining.length === 0 || !addsExactly(winPoints) || !addsExactly(tiePoints)) return null;
  if (Number.isNaN(goldCutoff)) return null;
  const teamCount = teams.length;
  const indexOf = new Map<string, number>();
  for (const team of teams) {
    if (indexOf.has(team.id) || !isCount(team.w) || !isCount(team.t) || !Number.isFinite(team.l))
      return null;
    indexOf.set(team.id, indexOf.size);
  }
  const me = indexOf.get(teamId);
  if (me === undefined) return null;
  /** Sides that are not league teams, the stand-in for an owed game among them: never ranked. */
  const outside: string[] = [];
  const sideOf = (id: string) => {
    const known = indexOf.get(id);
    if (known !== undefined) return known;
    indexOf.set(id, teamCount + outside.length);
    outside.push(id);
    return teamCount + outside.length - 1;
  };
  const gameCount = remaining.length;
  const away = new Int32Array(gameCount);
  const home = new Int32Array(gameCount);
  /** Each team's games left. */
  const left = new Int32Array(teamCount);
  let ownGames = 0;
  for (let g = 0; g < gameCount; g += 1) {
    const game = remaining[g];
    if (!game || !game.away || !game.home || game.away === game.home) return null;
    const a = sideOf(game.away);
    const b = sideOf(game.home);
    if (a >= teamCount && b >= teamCount) return null;
    away[g] = a;
    home[g] = b;
    if (a < teamCount) left[a] = (left[a] ?? 0) + 1;
    if (b < teamCount) left[b] = (left[b] ?? 0) + 1;
    if (a === me || b === me) ownGames += 1;
  }

  const win = winPoints * SCALE;
  const tie = tiePoints * SCALE;
  /** The most one game can add to a side. */
  const gain = Math.max(win, tie);
  const base = Float64Array.from(teams, (team) => team.w * win + team.t * tie);
  /** A team is out once this many others are ahead of it: `rank <= goldCutoff`, turned round. */
  const need = Math.floor(goldCutoff);
  const readsLosses = readsLossesOffPoints(settings);
  const ownLossesBefore = teams[me]?.l ?? 0;

  /*
   * The count on points alone. Each other team has a mark to reach (`mark`), its points so far and
   * the most its unsettled games can still add. "Out" asks whether `need` of them can reach their
   * marks at once, "in" whether fewer than `need` can be made to.
   */
  const points = new Float64Array(teamCount);
  const reach = new Float64Array(teamCount);
  const mark = new Float64Array(teamCount);
  const settled = new Uint8Array(gameCount);
  const inDoubt = new Uint8Array(teamCount);
  let winsLeft = 0;
  let lossesLeft = 0;
  let tiesLeft = 0;

  const count = (out: boolean): boolean => {
    let there = 0;
    let doubtful = 0;
    for (let t = 0; t < teamCount; t += 1) {
      const at = points[t] ?? 0;
      const target = mark[t] ?? 0;
      if (at >= target) {
        there += 1;
        inDoubt[t] = 0;
      } else if (at + (reach[t] ?? 0) >= target) {
        doubtful += 1;
        inDoubt[t] = 1;
      } else inDoubt[t] = 0;
    }
    if (out) {
      if (there + doubtful < need) return false;
      if (there >= need) return true;
    } else if (there >= need) return false;
    for (let g = 0; g < gameCount; g += 1) {
      if (settled[g]) continue;
      const a = away[g] ?? 0;
      const b = home[g] ?? 0;
      if (a === me || b === me) {
        // The team's own game: it matters who it is against only while that side is in doubt.
        const rival = a === me ? b : a;
        if (rival >= teamCount || !inDoubt[rival]) continue;
        const held = points[rival] ?? 0;
        settled[g] = 1;
        reach[rival] = (reach[rival] ?? 0) - gain;
        let found = false;
        if (lossesLeft > 0) {
          lossesLeft -= 1;
          points[rival] = held + win;
          found = count(out);
          lossesLeft += 1;
        }
        if (!found && tiesLeft > 0) {
          tiesLeft -= 1;
          points[rival] = held + tie;
          found = count(out);
          tiesLeft += 1;
        }
        if (!found && winsLeft > 0) {
          winsLeft -= 1;
          points[rival] = held;
          found = count(out);
          winsLeft += 1;
        }
        points[rival] = held;
        reach[rival] = (reach[rival] ?? 0) + gain;
        settled[g] = 0;
        return found;
      }
      if (a >= teamCount || b >= teamCount || !inDoubt[a] || !inDoubt[b]) continue;
      const heldA = points[a] ?? 0;
      const heldB = points[b] ?? 0;
      settled[g] = 1;
      reach[a] = (reach[a] ?? 0) - gain;
      reach[b] = (reach[b] ?? 0) - gain;
      /*
       * A result that gives neither side more than another result does is not worth trying when
       * the question wants them to have more, nor one that gives neither side less when it wants
       * less. Wanting more: a tie is the only one where it is worth a win, and not one at all
       * where it is worth nothing. Wanting less: the other way round.
       */
      const tryWins = out ? win > tie : tie > 0;
      const tryTie = out ? tie > 0 || win <= tie : tie < win || tie <= 0;
      let found = false;
      if (tryWins) {
        points[a] = heldA + win;
        found = count(out);
        points[a] = heldA;
        if (!found) {
          points[b] = heldB + win;
          found = count(out);
          points[b] = heldB;
        }
      }
      if (!found && tryTie) {
        points[a] = heldA + tie;
        points[b] = heldB + tie;
        found = count(out);
        points[a] = heldA;
        points[b] = heldB;
      }
      reach[a] = (reach[a] ?? 0) + gain;
      reach[b] = (reach[b] ?? 0) + gain;
      settled[g] = 0;
      return found;
    }
    // No game left that two sides in doubt contest: each takes what suits the question.
    return true;
  };

  const counted = (out: boolean, ownWins: number, ownLosses: number) => {
    for (let t = 0; t < teamCount; t += 1) {
      points[t] = base[t] ?? 0;
      reach[t] = (left[t] ?? 0) * gain;
    }
    mark[me] = Number.POSITIVE_INFINITY;
    settled.fill(0);
    winsLeft = ownWins;
    lossesLeft = ownLosses;
    tiesLeft = ownGames - ownWins - ownLosses;
    return count(out);
  };

  /** A team that level on points is never counted ahead, and one that always is. */
  const never = new Uint8Array(teamCount);
  const always = new Uint8Array(teamCount);

  /**
   * Whether some ending with the team winning exactly `ownWins` of its games and losing exactly
   * `ownLosses` leaves it out (`out`) or in: `NO`, `YES`, or `OPEN` where a tie scores nothing and
   * it comes down to how a level finish is read.
   */
  const exists = (out: boolean, tiesAhead: boolean, ownWins: number, ownLosses: number) => {
    const myPoints = (base[me] ?? 0) + ownWins * win + (ownGames - ownWins - ownLosses) * tie;
    if (!readsLosses) {
      // On points alone: level counts as ahead or it does not, and that is the whole of it.
      mark.fill(tiesAhead ? myPoints : myPoints + 1);
      return counted(out, ownWins, ownLosses) ? YES : NO;
    }
    /*
     * A level team is ahead on fewer losses, and its losses at the end are a range (`LossRange`):
     * no fewer than it has today, and no more than today's and every game left it does not win.
     * So one with more losses already than the team will end with is never ahead of it, and one
     * that cannot end with as many is always: both known before a game is played.
     */
    const mine = ownLossesBefore + ownLosses;
    teams.forEach((team, t) => {
      never[t] = team.l > mine || (team.l === mine && !tiesAhead) ? 1 : 0;
      const most = team.l + (left[t] ?? 0) - (myPoints - (base[t] ?? 0)) / win;
      always[t] = out && (most < mine || (most === mine && tiesAhead)) ? 1 : 0;
    });
    // With every level finish going the question's way: if not even then, there is none.
    for (let t = 0; t < teamCount; t += 1)
      mark[t] = out ? (never[t] ? myPoints + 1 : myPoints) : myPoints + 1;
    if (!counted(out, ownWins, ownLosses)) return NO;
    // With every one going against it: if even then, there is one.
    for (let t = 0; t < teamCount; t += 1)
      mark[t] = out ? (always[t] ? myPoints : myPoints + 1) : never[t] ? myPoints + 1 : myPoints;
    return counted(out, ownWins, ownLosses) ? YES : OPEN;
  };

  /** What `exists` has answered, by question, wins and losses; 0 where it has not been asked. */
  const width = ownGames + 1;
  const answered = new Uint8Array(4 * width * width);
  const remembered = (out: boolean, tiesAhead: boolean, ownWins: number, ownLosses: number) => {
    const at = (((out ? 2 : 0) + (tiesAhead ? 1 : 0)) * width + ownWins) * width + ownLosses;
    const known = answered[at] ?? 0;
    if (known !== 0) return known;
    const found = exists(out, tiesAhead, ownWins, ownLosses);
    answered[at] = found;
    return found;
  };
  /** The plain search's answers, for the questions the counts left open. */
  const walked = new Map<string, boolean>();

  return (requiredOwnWins, extraForcedLosses, mode, tiesAhead) => {
    // The wins and the losses come out of the same games (see `plainCutoff`).
    if (requiredOwnWins + extraForcedLosses > ownGames) return false;
    const out = mode === "all";
    let open = false;
    for (let wins = Math.max(0, Math.ceil(requiredOwnWins)); wins <= ownGames; wins += 1) {
      const fewest = Math.max(0, Math.ceil(extraForcedLosses));
      for (let losses = fewest; wins + losses <= ownGames; losses += 1) {
        // "All" fails on one ending that leaves the team out; "any" holds on one that has it in.
        const found = remembered(out, tiesAhead, wins, losses);
        if (found === YES) return !out;
        if (found === OPEN) open = true;
      }
    }
    if (!open) return out;
    const key = `${requiredOwnWins}|${extraForcedLosses}|${mode}|${tiesAhead}`;
    const known = walked.get(key);
    if (known !== undefined) return known;
    const answer = plainCutoff(
      teamId,
      teams,
      remaining,
      settings,
      requiredOwnWins,
      extraForcedLosses,
      mode,
      tiesAhead
    );
    walked.set(key, answer);
    return answer;
  };
};

/** The search for one team in one league: the quick one where it answers, else the plain one. */
export const cutoffSearch = (
  teamId: string,
  teams: Team[],
  remaining: Matchup[],
  settings: Settings
): CutoffSearch =>
  quickCutoff(teamId, teams, remaining, settings) ??
  ((requiredOwnWins, extraForcedLosses, mode, tiesAhead) =>
    plainCutoff(
      teamId,
      teams,
      remaining,
      settings,
      requiredOwnWins,
      extraForcedLosses,
      mode,
      tiesAhead
    ));
