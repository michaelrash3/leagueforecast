import type { FirestoreRestDocuments } from "../cloud/firestoreRest";
import { formatIsoDayShort, shiftIsoDay, todayIsoDay } from "../date";
import { isRecord } from "../validate";
import { BOARDS_WAIT_PATH } from "./boardsWaitPath";
import type { LiveReader } from "./viewStore";

/**
 * How long the boards wait for their next rebuild, said where a member's device can read it.
 *
 * A rebuild job that cannot go on (the day's budget or the month's spent, failures in a row, or
 * another run's reservation in its way) queues itself again for when it can and ends
 * (`rebuildJob.ts`, `defer`). The saves it was carrying had counted on it and queued no check of
 * their own, so the boards stay as they were until then, unless a later save's check, the catch-up
 * on GitHub or the nightly publishes them first. That time was written only to the job's control
 * document, which no browser may read, and to the nightly's log: Team Rankings said "from before
 * the latest changes" and nothing of how long that would last.
 *
 * So the job writes the time here as well, one small document beside the views (`live/boardsWait`,
 * which the rules let members get as they get the meta), and the board's label says it while the
 * board is behind the copy and the time is still to come (`liveLabel`). It is never cleared: a time
 * that has passed says nothing, and a board that has caught up is not behind, whatever is written.
 * A deferral lifted early, the owner having raised a cap, leaves its time on the label for the
 * minute or two until that rebuild publishes.
 *
 * The time is when the next run is queued for (`until`), which is when that run starts, not when
 * its boards are published: those come a rebuild later, and nothing here knows how long one takes.
 * So the label says what the time is, and promises no board by it (`boardsWaitWords`).
 */
export const BOARDS_WAIT_FORMAT = 1;

/**
 * How long after a save, or after a wait's time has passed, a page asks whether the job has said
 * it waits (`useBoardsWait`): three minutes. Nothing tells a page that the job deferred, since a
 * deferral writes this document and the job's own and never the meta the page watches, so the page
 * asks once, when a job its save started has had time to. That is, from the code and not from a
 * run that was timed: an edit's task is queued for the end of its two-minute window and five
 * seconds more (`REBUILD_WINDOW_S`, `REBUILD_SETTLE_S`), so up to 125 s after the save; the job it
 * launches takes the 20 s its metering counts to start (`REBUILD_STARTUP_S`) and writes a refused
 * reserve at once; the 35 s left are for the queue and the launcher's reads. A run queued for a
 * time starts at it, so the same three minutes cover that run putting itself off again. A job
 * that defers later (its budget used up mid-run), or one started by a pull's saves, which gather
 * for twenty-five minutes, is found the next time the page is looked at or the meta is heard.
 */
export const BOARDS_WAIT_AFTER_MS = 180_000;

/** What the job writes: when its next rebuild is queued for, why it waits, and when it said so. */
export const boardsWaitFields = (why: string, until: Date, now: Date): Record<string, unknown> => ({
  format: BOARDS_WAIT_FORMAT,
  why,
  until: until.toISOString(),
  at: now.toISOString(),
});

/**
 * The wait written over whatever the document held, tried again where another writer got in
 * between. It throws where Firestore does: the caller's deferral stands without it.
 */
export const noteBoardsWait = async (
  docs: Pick<FirestoreRestDocuments, "readAt" | "replace">,
  why: string,
  until: Date,
  now: Date
): Promise<boolean> => {
  for (let tries = 0; tries < 3; tries += 1) {
    const was = await docs.readAt(BOARDS_WAIT_PATH);
    if (await docs.replace(BOARDS_WAIT_PATH, boardsWaitFields(why, until, now), was?.token ?? null))
      return true;
  }
  return false;
};

/** When the boards wait until, as the document says it, or null where it says nothing readable. */
export const coerceBoardsWait = (raw: unknown): string | null => {
  if (!isRecord(raw) || raw.format !== BOARDS_WAIT_FORMAT) return null;
  const { until } = raw;
  return typeof until === "string" && !Number.isNaN(Date.parse(until)) ? until : null;
};

/**
 * The wait, through the signed-in member's reader of `live/`, or null: none written, none this
 * build reads, no reader, or the read failed. The label only says less for it.
 */
export const readBoardsWait = async (
  reader: () => Promise<LiveReader | null>
): Promise<string | null> => {
  try {
    const live = await reader();
    if (!live?.readBoardsWait) return null;
    return coerceBoardsWait(await live.readBoardsWait());
  } catch {
    return null;
  }
};

/**
 * The wait in the label's words, on the reader's own clock, or null once it is over: the time for
 * one that ends today, the time "tomorrow" for the usual one (a day's budget, back at New York's
 * midnight), and the day for one further off (a month's). It says what `until` is, the time the
 * next rebuild is queued for. It said "boards update again by" that time, which that rebuild cannot
 * meet, starting then and publishing when it is done.
 */
export const boardsWaitWords = (until: string, now: Date): string | null => {
  const ends = new Date(until);
  if (Number.isNaN(ends.getTime()) || ends.getTime() <= now.getTime()) return null;
  const today = todayIsoDay(now);
  const day = todayIsoDay(ends);
  const time = ends.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `next rebuild queued for ${
    day === today
      ? time
      : day === shiftIsoDay(today, 1)
        ? `${time} tomorrow`
        : formatIsoDayShort(day)
  }`;
};
