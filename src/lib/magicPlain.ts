import { standingsPoints } from "./sim";
import type { Matchup, Settings, Team } from "./types";

/*
 * The plain exact search behind the magic number: every way the games left can go, walked one game
 * at a time. It is the search as it was before `magicQuick.ts`, kept for two reasons. It answers
 * where the quick one will not: a season with nothing left to play; points that do not add exactly
 * (a win worth 0.3), where it is the order of the additions that decides whether two teams are
 * level, and only walking the games in order repeats it; and, where a tie scores nothing, a level
 * finish that only a team's losses settle. And it is what the quick search is held to:
 * `magicQuick.test.ts` asks both the same questions of the same leagues.
 */

export type PointsMap = Record<string, number>;

export type OutcomeMode = "any" | "all";

export const remainingGamesFor = (teamId: string, remaining: Matchup[]) =>
  remaining.filter((g) => g.away === teamId || g.home === teamId);

const buildPointsMap = (teams: Team[], settings: Settings): PointsMap => {
  const out: PointsMap = {};
  teams.forEach((t) => {
    out[t.id] = standingsPoints(t, settings);
  });
  return out;
};

const sortedTeamIds = (teams: Team[]) => teams.map((t) => t.id).sort();

/**
 * Where a team finishes on points, with every team level with it counted ahead or none of them.
 *
 * The solver works on points alone, and a tie on points is settled in the table by fewer losses
 * and then the league's tiebreakers, which depend on results nobody has yet. It used to settle
 * the tie by the teams' ids, which are the first letters of their names, so a team level on
 * points at the cut line was told it had clinched or been eliminated by how its name sorted: in
 * this league "513 FORCE - BOULEY" won every tie. Simulated over double round robins with the
 * pool's own 3.3% tie rate, 11-20% of finished seasons had a line that contradicted the table.
 *
 * So each claim asks the side of the tie that makes it safe. "Clinches" counts every level team
 * ahead (`tiesAhead`), and "eliminated" counts none of them; where only the other side holds, the
 * answer is that the tiebreakers decide (`MagicResult.tiebreak`).
 */
/**
 * Each team's losses at the end of a branch, as far as its points say: the fewest and the most it
 * can have (`lossRange` in `solveCutoff`). One number where its points settle it.
 */
type LossRange = { least: PointsMap; most: PointsMap };

const rankOfTeam = (
  teamId: string,
  points: PointsMap,
  losses: LossRange | null,
  teams: Team[],
  tiesAhead: boolean,
  /**
   * Where a team's losses are a range, which end to read: the team's most against each rival's
   * fewest, the worst it can be, for a claim about every way things can go; or its fewest against
   * their most, for whether any way puts it in.
   */
  worst: boolean
) => {
  const my = points[teamId] ?? 0;
  const mine = losses ? ((worst ? losses.most : losses.least)[teamId] ?? 0) : 0;
  let above = 0;
  for (const t of teams) {
    if (t.id === teamId) continue;
    const p = points[t.id] ?? 0;
    if (p > my) above += 1;
    else if (p === my) {
      // The table's next step after points (`rankTeams`): fewer losses goes ahead, before any
      // tiebreaker. Only a tie on both, or losses not known, is the tiebreakers' to settle.
      const theirs = losses ? ((worst ? losses.least : losses.most)[t.id] ?? 0) : 0;
      if (losses && theirs !== mine) {
        if (theirs < mine) above += 1;
      } else if (tiesAhead) above += 1;
    }
  }
  return above + 1;
};

/** Whether a team's losses can be read off its points: a tie scores nothing and a win something. */
export const readsLossesOffPoints = (settings: Pick<Settings, "winPoints" | "tiePoints">) =>
  settings.tiePoints <= 0 && settings.winPoints > 0;

/**
 * Exact playoff-math solver.
 *
 * Complexity is exponential in remaining games: O(3^G), a win either way or a tie, where G is
 * remaining.length.
 *
 * Guardrails:
 * - Memoization collapses many equivalent states and is effective in practical schedules.
 * - This must stay exact: when schedules grow too large for acceptable latency, callers
 *   should cap usage by remaining-game count and/or route to a future approximation mode.
 */
export const plainCutoff = (
  teamId: string,
  teams: Team[],
  remaining: Matchup[],
  settings: Settings,
  requiredOwnWins: number,
  extraForcedLosses: number,
  mode: OutcomeMode,
  tiesAhead: boolean
) => {
  const base = buildPointsMap(teams, settings);
  const myRemaining = remainingGamesFor(teamId, remaining).length;
  /*
   * The wins and the losses come out of the same games, so it is their total that has to fit.
   *
   * Checked against the count each on its own, an unsatisfiable pair got through — one win and
   * three losses out of three games — and every branch then fell outside the scenario. Vacuously
   * true under `all`, which is to say the team was told a scenario it cannot reach would clinch
   * for it. Asking for a win in a season with nothing left to play is the same mistake, and this
   * covers that too, since both terms are counts of games.
   */
  if (requiredOwnWins + extraForcedLosses > myRemaining) return false;

  const ids = sortedTeamIds(teams);
  /*
   * Each team's losses at the end of a branch, as far as they can be read from its points alone:
   * with ties worth nothing, the points a team gains are its wins, and every game left is played by
   * the end. Carrying losses through the search instead multiplied the states it remembers, and
   * made the exact answer ten times slower on a full table; read off the points, they cost nothing.
   *
   * What the points do not say is how the games it did not win went, lost or tied, since a tie is
   * worth what a loss is. So a team's losses are a range. This used to read every one as a loss,
   * and the search below played no tie at all where a tie scores nothing, as if such a game could
   * not end level. It can, and the forecast draws it. Three teams at 3-1-1, 3-1 and 3-1 with the
   * last two to meet: either winning leaves the first second, and it was told "Already clinched" at
   * a cut of two; level, all three end 3-1-1 and the tiebreakers decide. Over 1,500 random leagues
   * at Tie Points 0, each claim checked against every way the season could end, 296 claims were
   * wrong; none is now (`magic.test.ts` holds the case above).
   *
   * The range is as narrow as the wins allow, because a win is somebody's loss. For each pair with
   * games left between them, how many of those one side won is held between a least and a most:
   * no more than they play, than the winner's wins, or than the games the other side did not win
   * off it; and no fewer than the wins the winner could not have taken off anyone else. Each of
   * those narrows the others, so they are worked round until nothing moves. A team's losses are
   * then the sum over its rivals. With one game left that is one number; so it is down a chain,
   * where one team's only win must have been over a second, whose own must then have been over a
   * third. The team asked about is one number always: its own losses are counted as the search
   * goes (`forcedLosses`). Where a tie scores, points cannot tell a win from two ties, so losses
   * go unread and a level finish on points is left to the tiebreakers, as before.
   */
  /** Each pairing with games left, both ways round: `winner` over `loser`, of `games` between them. */
  const pairings: { winner: string; loser: string; games: number; back: number }[] = [];
  const pairingOf = new Map<string, number>();
  remaining.forEach((game) => {
    [
      [game.away, game.home],
      [game.home, game.away],
    ].forEach(([winner, loser]) => {
      if (!winner || !loser) return;
      const key = `${winner}>${loser}`;
      const at = pairingOf.get(key);
      if (at !== undefined) {
        const held = pairings[at];
        if (held) held.games += 1;
        return;
      }
      pairingOf.set(key, pairings.length);
      pairings.push({ winner, loser, games: 1, back: -1 });
    });
  });
  pairings.forEach((pairing) => {
    pairing.back = pairingOf.get(`${pairing.loser}>${pairing.winner}`) ?? -1;
  });
  const readsLosses = readsLossesOffPoints(settings);
  const lossRange = (points: PointsMap, ownLosses: number): LossRange => {
    const wins = new Map<string, number>();
    const winsOf = (id: string) => {
      const known = wins.get(id);
      if (known !== undefined) return known;
      const won = Math.round(((points[id] ?? 0) - (base[id] ?? 0)) / settings.winPoints);
      wins.set(id, won);
      return won;
    };
    const fewest = pairings.map(() => 0);
    const most = pairings.map((pairing) => Math.min(pairing.games, winsOf(pairing.winner)));
    // Worked round until nothing moves; each pass only narrows, so it ends.
    for (let moved = true; moved;) {
      moved = false;
      const fewestBy = new Map<string, number>();
      const mostBy = new Map<string, number>();
      pairings.forEach((pairing, at) => {
        fewestBy.set(pairing.winner, (fewestBy.get(pairing.winner) ?? 0) + (fewest[at] ?? 0));
        mostBy.set(pairing.winner, (mostBy.get(pairing.winner) ?? 0) + (most[at] ?? 0));
      });
      pairings.forEach((pairing, at) => {
        const won = winsOf(pairing.winner);
        const low = fewest[at] ?? 0;
        const high = most[at] ?? 0;
        // Its other wins at their most leave these; its other wins at their fewest allow these.
        const least = Math.max(low, won - ((mostBy.get(pairing.winner) ?? 0) - high));
        const atMost = Math.min(
          high,
          won - ((fewestBy.get(pairing.winner) ?? 0) - low),
          pairing.games - (fewest[pairing.back] ?? 0)
        );
        if (least !== low || atMost !== high) moved = true;
        fewest[at] = least;
        most[at] = Math.max(least, atMost);
      });
    }
    const least: PointsMap = {};
    const mostLost: PointsMap = {};
    pairings.forEach((pairing, at) => {
      least[pairing.loser] = (least[pairing.loser] ?? 0) + (fewest[at] ?? 0);
      mostLost[pairing.loser] = (mostLost[pairing.loser] ?? 0) + (most[at] ?? 0);
    });
    const range: LossRange = { least: {}, most: {} };
    teams.forEach((team) => {
      if (team.id === teamId) {
        range.least[team.id] = range.most[team.id] = team.l + ownLosses;
        return;
      }
      range.least[team.id] = team.l + (least[team.id] ?? 0);
      range.most[team.id] = team.l + (mostLost[team.id] ?? 0);
    });
    return range;
  };
  const memo = new Map<string, boolean>();
  const finalRank =
    remaining.length === 0 ? teams.find((team) => team.id === teamId)?.rank : undefined;

  const dfs = (idx: number, ownWins: number, forcedLosses: number, points: PointsMap): boolean => {
    if (idx === remaining.length) {
      /*
       * This branch is outside the scenario being asserted, so it is not evidence either way.
       *
       * Which way "not evidence" falls depends on what is being asked. "all" asks whether the
       * team is in the cutoff in *every* branch where it wins at least `requiredOwnWins` and
       * loses at least `extraForcedLosses` — so a branch that does not meet those minimums is
       * vacuously fine and must not count against it. "any" asks whether there is *some* such
       * branch, and a branch outside the scenario is not one.
       *
       * Returning false either way is what made a magic number unreachable. `every` over the
       * branches meant the claim "N more wins clinches" was refused by the branch where the team
       * wins none — which is every schedule with a game left in it — so `magicForGold` fell
       * through to "Cannot mathematically clinch a Gold Bracket spot." for every team that had
       * not already clinched, including the ones a single win would settle it for.
       */
      if (ownWins < requiredOwnWins || forcedLosses < extraForcedLosses) return mode === "all";
      // A season with nothing left is the table's to answer, tiebreakers and all.
      if (finalRank !== undefined) return finalRank <= settings.goldCutoff;
      /*
       * Who lost is worked out only where it can matter: with enough teams above on points alone
       * the team is out, and with too few above or level it is in, whoever lost what. That is most
       * endings, and working the losses out for every one of them made the search several times
       * slower than where a tie scores.
       */
      if (readsLosses) {
        const my = points[teamId] ?? 0;
        let above = 0;
        let level = 0;
        for (const team of teams) {
          if (team.id === teamId) continue;
          const theirs = points[team.id] ?? 0;
          if (theirs > my) above += 1;
          else if (theirs === my) level += 1;
        }
        if (above >= settings.goldCutoff) return false;
        if (above + level < settings.goldCutoff) return true;
      }
      // "all" is a claim about every way a branch's games can have gone, "any" about one of them.
      const range = readsLosses ? lossRange(points, forcedLosses) : null;
      return (
        rankOfTeam(teamId, points, range, teams, tiesAhead, mode === "all") <= settings.goldCutoff
      );
    }

    const pointsKey = ids.map((id) => points[id] ?? 0).join(",");
    const key = `${mode}|${idx}|${ownWins}|${forcedLosses}|${pointsKey}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    const g = remaining[idx];
    if (!g) {
      memo.set(key, false);
      return false;
    }

    const outcomes: Array<{ next: PointsMap; own: number; loss: number }> = [
      {
        next: { ...points, [g.away]: (points[g.away] ?? 0) + settings.winPoints },
        own: ownWins + (g.away === teamId ? 1 : 0),
        loss: forcedLosses + (g.home === teamId ? 1 : 0),
      },
      {
        next: { ...points, [g.home]: (points[g.home] ?? 0) + settings.winPoints },
        own: ownWins + (g.home === teamId ? 1 : 0),
        loss: forcedLosses + (g.away === teamId ? 1 : 0),
      },
    ];

    // And level, whatever a tie is worth: a game can end so where it scores nothing.
    outcomes.push({
      next: {
        ...points,
        [g.away]: (points[g.away] ?? 0) + settings.tiePoints,
        [g.home]: (points[g.home] ?? 0) + settings.tiePoints,
      },
      own: ownWins,
      loss: forcedLosses,
    });

    const result =
      mode === "any"
        ? outcomes.some((o) => dfs(idx + 1, o.own, o.loss, o.next))
        : outcomes.every((o) => dfs(idx + 1, o.own, o.loss, o.next));

    memo.set(key, result);
    return result;
  };

  return dfs(0, 0, 0, base);
};
