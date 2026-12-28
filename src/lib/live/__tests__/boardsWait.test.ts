import { describe, expect, it } from "vitest";
import {
  BOARDS_WAIT_AFTER_MS,
  BOARDS_WAIT_FORMAT,
  boardsWaitFields,
  boardsWaitWords,
  coerceBoardsWait,
  noteBoardsWait,
  readBoardsWait,
} from "../boardsWait";
import { BOARDS_WAIT_PATH } from "../boardsWaitPath";
import { REBUILD_SETTLE_S, REBUILD_WINDOW_S } from "../rebuildPlan";
import { REBUILD_STARTUP_S } from "../rebuildWorkerProtocol";
import type { LiveReader } from "../viewStore";

/*
 * How long the boards wait for their next rebuild (`boardsWait.ts`): what the rebuild job writes
 * when it puts its next run off, and what the board's label makes of it. Times are made in the
 * zone the test runs in, as the reader's own clock reads them.
 */

const NOW = new Date(2027, 3, 15, 15, 0);
const at = (day: number, hour: number, minute: number): string =>
  new Date(2027, 3, day, hour, minute).toISOString();

const reader =
  (more: Partial<LiveReader>): (() => Promise<LiveReader | null>) =>
  async () => ({ readMeta: async () => null, getChunk: async () => null, ...more });

describe("how long the boards wait", () => {
  it("is written whole over what was there, and again where another writer got in between", async () => {
    const until = new Date(at(16, 0, 1));
    const written: { path: string; fields: Record<string, unknown>; token: string | null }[] = [];
    let refusals = 1;
    const docs = {
      readAt: async () => ({ fields: { format: 1, until: "old" }, token: `t${written.length}` }),
      replace: async (path: string, fields: Record<string, unknown>, token: string | null) => {
        written.push({ path, fields, token });
        return refusals-- <= 0;
      },
    };
    expect(await noteBoardsWait(docs, "day-cap", until, NOW)).toBe(true);
    expect(written).toHaveLength(2);
    expect(written[1]).toEqual({
      path: BOARDS_WAIT_PATH,
      fields: {
        format: BOARDS_WAIT_FORMAT,
        why: "day-cap",
        until: until.toISOString(),
        at: NOW.toISOString(),
      },
      token: "t1",
    });
    refusals = 9;
    expect(await noteBoardsWait(docs, "day-cap", until, NOW)).toBe(false);
    // The first write of all, to a document that is not there yet.
    const none = { readAt: async () => null, replace: async () => true };
    expect(await noteBoardsWait(none, "busy", until, NOW)).toBe(true);
  });

  it("is read as a time, or as nothing", async () => {
    const fields = boardsWaitFields("month-cap", new Date(at(16, 0, 1)), NOW);
    expect(coerceBoardsWait(fields)).toBe(at(16, 0, 1));
    expect(coerceBoardsWait({ ...fields, format: 2 })).toBeNull();
    expect(coerceBoardsWait({ ...fields, until: "midnight" })).toBeNull();
    expect(coerceBoardsWait({ ...fields, until: 5 })).toBeNull();
    expect(coerceBoardsWait(null)).toBeNull();
    expect(await readBoardsWait(reader({ readBoardsWait: async () => fields }))).toBe(at(16, 0, 1));
    expect(await readBoardsWait(reader({ readBoardsWait: async () => null }))).toBeNull();
    // A reader from before the document, no reader at all, and a read that fails.
    expect(await readBoardsWait(reader({}))).toBeNull();
    expect(await readBoardsWait(async () => null)).toBeNull();
    expect(
      await readBoardsWait(reader({ readBoardsWait: () => Promise.reject(new Error("offline")) }))
    ).toBeNull();
  });

  it("is said as the time the next rebuild is queued for: today, tomorrow, or the day; and not once it is over", () => {
    const said = [
      boardsWaitWords(at(15, 15, 21), NOW),
      boardsWaitWords(at(16, 0, 1), NOW),
      boardsWaitWords(new Date(2027, 4, 1, 0, 1).toISOString(), NOW),
    ];
    expect(said).toEqual([
      "next rebuild queued for 3:21 PM",
      "next rebuild queued for 12:01 AM tomorrow",
      "next rebuild queued for Sat, May 1",
    ]);
    // The time is when that run starts, and its boards come a rebuild later: none is promised
    // "by" it, as the label did.
    for (const words of said) expect(words).not.toMatch(/\bby\b|update/);
    expect(boardsWaitWords(NOW.toISOString(), NOW)).toBeNull();
    expect(boardsWaitWords(at(15, 14, 59), NOW)).toBeNull();
    expect(boardsWaitWords("midnight", NOW)).toBeNull();
  });

  it("is asked for again once a job this device's save started has had time to say it waits", () => {
    // An edit's save, or a league's: its window, its settle, and the job's start-up.
    for (const kind of ["edit", "league"] as const)
      expect(BOARDS_WAIT_AFTER_MS).toBeGreaterThanOrEqual(
        (REBUILD_WINDOW_S[kind] + REBUILD_SETTLE_S[kind] + REBUILD_STARTUP_S) * 1000
      );
    // And not so long after that the page has been left: within five minutes.
    expect(BOARDS_WAIT_AFTER_MS).toBeLessThanOrEqual(300_000);
  });
});
