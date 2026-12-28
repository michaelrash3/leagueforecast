/**
 * The version of the rules the boards are built by, apart from the rest of what a published board
 * is (`boardShape.ts`, which re-exports it): League Standings' answers from the server are read
 * against it (`leagueAnswers.ts`) at start, and only Team Rankings reads the boards themselves.
 */

/**
 * The version of the rules that turn a stored pool into boards, raised by any change meant to move
 * a board's numbers, rows or order: the commit that says so under "Pin, then change" raises it too,
 * and `boardParity.test.ts` keeps one fingerprint of the fixture's boards for each. A publish of
 * boards records it (`BuiltFrom.rules`), and one under older rules than the boards already
 * published writes nothing, so code left running after a failed deploy cannot undo newer boards.
 * It only ever goes up: undoing a change that raised it raises it again, with a fingerprint of its
 * own, or every publish after would be refused as older. What a row says about its club beside
 * its numbers (`BoardFacts`) moves no number, row or order, so it raises nothing here; a change to
 * that shape raises `LIVE_SCHEMA`.
 *
 * It was raised once without moving anything, to 3, as a barrier to the publishers from before the
 * boards' shape (`BOARD_SHAPE`). Those know nothing of a shape. One still running once the boards
 * carried a fit (a rebuild or a nightly on the older build, a GitHub re-run of an older run, which
 * checks out that run's own commit, or a rollback) found the boards stale or current by their rules
 * alone, which were its own, so its publish was let through: it wrote boards with no fit over them,
 * and a meta that had dropped the shape it could not read, and members went without what each game
 * did until a publisher of the new build ran again (found by Codex on #371). A raise of the rules is
 * the one thing such a publisher stands aside for, its rebuild before it builds and its publish
 * before it writes, and neither its rebuilds nor its nightly count that as a failure. So 3 moved no
 * number, row or order, and `boardParity.test.ts` holds it to 2's fingerprint. A device of a build
 * from before it labels the boards as built by another version of the app (`liveLabel`) until it
 * loads a newer build, which is so.
 *
 * A later change of shape needs no such raise: every build that records the shape refuses a publish
 * of an older shape than the boards published, as it refuses one under older rules.
 *
 * 1: the boards as L2 first built them. 2: a league team said not to be in Team Rankings carried
 * onto a club of its own (`offClubIdFor`), not onto a club of its name. 3: nothing moved; raised so
 * that the publishers from before the boards' shape stand aside for boards that carry a fit
 * (`BOARD_SHAPE` 1). 4: a year of age worth what it measured at each level (`AGE_STEP_RUNS`),
 * four runs from 9U to 10U, rather than two runs at every level. 5: a club removed automatically as
 * plainly made up, and every game naming it, are left off every board (`autoRemoved.ts`).
 * 6: a bounded one-run deduction for observed circular opponent schedules (`circularSchedule.ts`).
 * 7: each club's rating starts at its league's level, below average by as much as the league keeps
 * to itself (`scheduleCommunities.ts`), and 6's deduction is gone; a row says where it started
 * (`levelPrior`, `outsideGames`) and carries no `scheduleDeduction`.
 * 8: a third copy of a game that already counts (`ScoutGame.countedElsewhere`) is left off every
 * board, so the club it names is credited with the game once.
 * 9: a game won by 31 to 39 runs counts, as a result; only a win by forty or more is suspected of
 * being made up (`IMPLAUSIBLE_MARGIN`), the user's line of 21 October 2026.
 * 10: a club whose web of games five games out reaches fewer than a tenth of the typical club's is
 * listed after every club whose web reaches that many (`teamRankings/opponentWeb.ts`), the owner's
 * rule of 26 October 2026; no number moves, only the order and the places.
 * 11: a matchup's odds read on a curve as wide as its two clubs' evidence (`matchupOddsWidth`),
 * narrower about a proven pair and as wide or wider about a thin one, where one curve of the age
 * read every matchup; each row carries its club's error for it (`ratingError`). No rating, row or
 * order moves; The Weekly's odds on every board do, and with them which game is the week's and
 * which results were upsets.
 * 12: Team Rankings' ridge is half a game where it was 1.5 (`SCOUT_SHRINKAGE`), in the fit and in
 * what its evidence reads (a club's weighed games, its discount, its error). A matchup's odds widen
 * by 2.4 of the two clubs' errors' variance where they widened by 1.6 (`MATCHUP_ODDS_ERROR_WEIGHT`),
 * and a shown rating sits 1.5 standard errors below the fit's where it sat one
 * (`EVIDENCE_STANDARD_ERRORS`), so a short record does not climb the table on the weaker pull. The
 * owner chose these on 17 and 18 November 2026, on the model sweep's three months. Every rating,
 * margin, error and chance moves, and with them the order, the places and The Weekly. A board
 * carries the ridge and discount it was fitted with (`BoardFit.shrink`, `BoardFit.errors`), so one
 * built under 11 still reads as it was built until it is rebuilt.
 * 13: a matchup's projected margin is the shown ratings' gap pulled toward even by its two clubs'
 * errors (`matchupMarginShare`, `MATCHUP_MARGIN_SHRINK`), against the variance of the year's
 * ratings, which each row carries (`ratingVariance`); the owner's choice of 21 November 2026, on the
 * model sweep's three months. No rating, chance, row or order moves; every margin does, and with it
 * The Weekly's game of the week as it states one. A row of a board built under 12 carries no
 * variance, so its matchups state the whole gap until the board is rebuilt.
 * 14: a fit reads its clubs and its games in an order of its own, the clubs by id and the games by
 * the clubs they name (`teamRankings/fitOrder.ts`), where it read both as the pool happened to be
 * stored; a web's typical is read off clubs spaced evenly by id (`WEB_SAMPLE`); a league team
 * carried onto a club by its name alone goes onto the one of the lowest id of that name
 * (`resolveOrCreateTeam`); and a club that has played two levels as often is at home at the
 * younger (`homeLevelOf`). The same pool now gives the same boards however it is stored
 * (`boardOrder.test.ts`). The leagues a rating starts from are found by walking the clubs in turn
 * (`scheduleCommunities.ts`), so walking them in another order finds other leagues: nearly every
 * rating moves a little and some places with it. On the fixture's 28 boards, 3,943 of 3,957 shown
 * ratings moved, half by less than 0.0005 runs, nine in ten by less than 0.0075 and the furthest by
 * 0.55; 283 places moved, none by more than five, and no board's first ten clubs changed.
 * 15: a board's week (`theWeekly`) is the same from the same games in whatever order they are
 * stored, which 14 said of a whole board and did not make so of its week: the week reads the
 * pool's games, not the fit's, and left three ties to their order. Of two games of one day that no
 * start tells apart, a streak reads the one not won as the later, so a run is never counted through
 * a loss that may have ended it; upsets of one chance on one day, as every one at the floor is, go
 * by the board, the higher club beaten first and then the lower club that beat it; and of two
 * games ahead level on the odds, the places and the day, the earlier start is the week's. No
 * rating, row or order moves. A week holding such a tie can: on the 60-clubs-a-page fixture of
 * seed 2 one club of one board reads a streak of 5 where its stored order gave 6, and the
 * 300-a-page fixture, which holds none, moved in no week of its 28 boards.
 */
export const BOARD_RULES = 15;
