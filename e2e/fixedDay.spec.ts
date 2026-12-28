import { readdirSync, readFileSync } from "node:fs";
import { expect, test, TODAY } from "./fixedDay";

/**
 * No spec reads the real clock (`fixedDay.ts`).
 *
 * The specs are listed from the directory rather than written out here, so one added later is
 * held to this the day it is added: taking `test` from Playwright itself is the whole of what it
 * takes to run on the real clock, and nothing else would say so until the calendar did.
 */
test("every spec takes its test from fixedDay.ts", () => {
  const specs = readdirSync("e2e").filter((file) => file.endsWith(".spec.ts"));
  expect(specs.length, "no specs found: has e2e moved?").toBeGreaterThan(1);
  const onTheRealClock = specs.filter((file) =>
    /from\s+["']@playwright\/test["']/.test(readFileSync(`e2e/${file}`, "utf8"))
  );
  expect(
    onTheRealClock,
    `On Playwright's own test, and so on the real clock: ${onTheRealClock.join(", ")}. Import test, expect and the types from "./fixedDay" instead, so the page's day is the same on every run.`
  ).toEqual([]);
});

test("a page opens on the fixed day, and its timers still run", async ({ page }) => {
  await page.goto("/");
  const read = () => page.evaluate(() => Date.now());
  expect(await read()).toBe(TODAY.getTime());
  // A timer fires, and the day has not moved under it.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
  expect(await read()).toBe(TODAY.getTime());
});
