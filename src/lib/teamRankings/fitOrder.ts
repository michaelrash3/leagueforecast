/**
 * The order a fit reads its clubs and games in: one the data itself decides, so the same pool gives
 * the same board however it happens to be stored.
 *
 * A fit used to read its clubs in the roster's order and its games in the order they were kept, and
 * three things turned on that. The communities a rating starts from (`scheduleCommunities.ts`) are
 * found by walking the clubs one at a time, each joining the neighbour's league that gains most, so
 * a different walk finds different leagues. A floating-point sum depends on the order it is added
 * in, and the solver, the recency weights' mean and the strength of schedule are all sums over the
 * games. And a tie the table's own order leaves stood in the order the roster gave. Measured on
 * the 300-clubs-a-page fixture (`scripts/poolFixture.ts`, 3,034 clubs and 8,520 games) with the
 * same clubs and games stored in another order:
 * - the roster shuffled moved 3,955 of the boards' 3,957 shown ratings, the furthest by 0.39 runs,
 *   and 1,359 places, one club by twelve; 1,730 rows said their league had played a different
 *   number of games outside itself, by as many as 31;
 * - the games shuffled moved 3,518 shown ratings in the last bits (none past 6.7e-15) and two
 *   clubs tied to that bit swapped schedule ranks.
 *
 * So a fit puts both in an order of its own before it reads either: its clubs by id, and its games
 * by the two clubs they name, then by everything else the fit reads of a game. Ids compare by code
 * unit, never by a locale's collation, so the order is the same on every engine and in every
 * language a server or a browser runs in.
 *
 * It costs a sort of each. On a made-up year of the cloud copy's size (160,000 clubs, 400,000
 * games) the clubs took 0.17 s and the games 0.44 s, the median of five on a machine that other
 * jobs were sharing, beside a fit of about 4 s. Every board of the 1,100-clubs-a-page fixture
 * (11,114 clubs, 31,951 games) was built in 1.3 to 1.5 s with the sorts and 1.2 to 1.5 s without,
 * the fastest of four, twice each: no difference that could be told from the machine's own. The
 * games are sorted as whole numbers, a club's place in the order above, and a text is only
 * compared between two games of the same two clubs.
 */
import type { ScoutGame, ScoutTeam } from "./types";
import { ratedMargin } from "./games";

/** Two texts by code unit: the same answer on every engine, where `localeCompare` is the locale's. */
export const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A fit's clubs in its own order: by id. A new array; the roster is left as it was. */
export const clubsInFitOrder = <Club extends Pick<ScoutTeam, "id">>(
  clubs: readonly Club[]
): Club[] => clubs.slice().sort((a, b) => byCodeUnit(a.id, b.id));

/** A game as a fit holds one: the row, and the age gap between its two sides. */
type Rated = { game: ScoutGame; ageGap: number };

/**
 * A fit's games in its own order: by side A's club, then side B's, each by its place in `clubIds`
 * (the fit's clubs, already in theirs), then by the day, the margin and the age gap, which is all
 * the fit reads of a game, and last by the game's own id and page so that no two different rows
 * are left to the order they came in. A side that is not among the clubs goes after every club, by
 * its id. A new array.
 */
export const gamesInFitOrder = <Game extends Rated>(
  rated: readonly Game[],
  clubIds: readonly string[]
): Game[] => {
  const place = new Map<string, number>();
  clubIds.forEach((id, at) => place.set(id, at));
  const count = rated.length;
  const sideA = new Int32Array(count);
  const sideB = new Int32Array(count);
  rated.forEach(({ game }, at) => {
    sideA[at] = place.get(game.teamAId) ?? clubIds.length;
    sideB[at] = place.get(game.teamBId) ?? clubIds.length;
  });
  const outside = clubIds.length;
  const order = Array.from({ length: count }, (_, at) => at);
  order.sort((x, y) => {
    const byClubs = sideA[x]! - sideA[y]! || sideB[x]! - sideB[y]!;
    if (byClubs !== 0) return byClubs;
    const a = rated[x]!;
    const b = rated[y]!;
    return (
      (sideA[x] === outside ? byCodeUnit(a.game.teamAId, b.game.teamAId) : 0) ||
      (sideB[x] === outside ? byCodeUnit(a.game.teamBId, b.game.teamBId) : 0) ||
      byCodeUnit(a.game.date ?? "", b.game.date ?? "") ||
      (ratedMargin(a.game) ?? 0) - (ratedMargin(b.game) ?? 0) ||
      a.ageGap - b.ageGap ||
      byCodeUnit(a.game.id, b.game.id) ||
      byCodeUnit(a.game.ageGroupId, b.game.ageGroupId)
    );
  });
  return order.map((at) => rated[at]!);
};
