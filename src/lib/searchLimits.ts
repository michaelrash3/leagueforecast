/*
 * How few games a season must have left before each exact search runs on the render path. They
 * lived at the top of App.tsx while App was the only place that ran these searches; the hooks that
 * App's sections moved into run some of them too, so the limits sit here, where both can read them.
 */

// The exact search runs on the thread that draws the page, so it is asked only this late. At the
// points a league usually sets it is quick here and well beyond (`magicQuick.ts`: 0.1 ms a team
// at fifteen games left, where it was 10.8 s). The limit stays for the leagues it is not quick
// for: with a tie worth nothing a team level at the cut is still walked game by game, 1.3 s at
// worst at fifteen, and points that do not add exactly (a win worth 0.3) always are, at the old
// cost, which trebles with each game.
export const EXACT_MAGIC_REMAINING_GAME_LIMIT = 15;
// One-game seed swing projections are O(remaining games²) because each game
// needs away-win and home-win season projections. On a freshly imported full
// schedule this can otherwise block the browser before the confirmation toast
// and first render complete.
export const EXACT_SCENARIO_REMAINING_GAME_LIMIT = 60;
// The needed results for the followed team (`neededResults`): one exact search per side of each
// game left, so asked only once the season is this close to done.
export const NEEDS_REMAINING_GAME_LIMIT = 10;
