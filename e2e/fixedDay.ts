import { test as base } from "@playwright/test";

export { expect, type Page, type TestInfo } from "@playwright/test";

/**
 * The day every spec's browser says it is: Friday 30 October 2026, at noon.
 *
 * The demo season is dated from the day it is loaded (`demoSeason.ts`): its fifth round on that
 * day, four a week apart behind it and two ahead, none outside the half of the baseball year the
 * day is in. Loaded on a half's first day, 1 January or 1 August, the first five rounds all fall on
 * that day and all eighteen finals share one date, and the Season race, which draws nothing under
 * two game days, has no line to wait for: the phone spec loaded the demo off the real clock and
 * would have timed out in CI on 1 January 2027, as it did here with this day set to that one.
 *
 * 30 October is mid-season: the demo's rounds run 2 October to 13 November, each on a day of its
 * own, nearly nine weeks after the half's first day and nearly seven before its last. It is also
 * the day Team Rankings' seeded pools need. The one in `design.spec.ts` was already held on this
 * Friday, its eight weekends played and the next a day off; the one in
 * `teamRankingsSections.spec.ts` is four finals of September 2026, which the real clock had played
 * and a day in May 2026 had not: tried there first, that spec drew no club. Noon, so the day is the
 * same in whatever time zone the machine keeps.
 */
export const TODAY = new Date("2026-10-30T12:00:00");

/**
 * `test`, with its browser's clock held on `TODAY` before any page is opened. `Date` is held and
 * timers still run, so nothing that waits is slowed. A spec that needs another day asks for it,
 * `test.use({ today })`; `null` is the real clock, for the one that measures time passing and reads
 * no calendar (`tabs.spec.ts`).
 *
 * Every spec takes `test` from here and not from Playwright, which `fixedDay.spec.ts` checks: a
 * spec on the real clock passes on the day it is written and fails on a day nobody changed it.
 */
export const test = base.extend<{ today: Date | null }>({
  today: [TODAY, { option: true }],
  context: async ({ context, today }, use) => {
    if (today) await context.clock.setFixedTime(today);
    await use(context);
  },
});
