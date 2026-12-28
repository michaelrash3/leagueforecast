import { useEffect, useReducer, useState } from "react";
import { BOARDS_WAIT_AFTER_MS, readBoardsWait } from "../lib/live/boardsWait";
import type { LiveReader } from "../lib/live/viewStore";

const next = (count: number): number => count + 1;

/**
 * When the rebuild job's next run is queued for (`boardsWait.ts`), for the label of a board that
 * is behind the copy, which is the one time the label says it: null where the job has said none.
 *
 * The document is read when the board falls behind and each time the server answers for the meta.
 * That alone left an open page without it, since a job defers minutes after the save that left the
 * board behind and writes nothing the page watches: the wait was never shown on a page opened
 * before the deferral, and a second deferral never replaced the first. A watch on the document
 * would tell, and so would asking every minute, but each is paid for by the read and the owner is
 * the one reader, so the page asks at the few moments an answer can have changed:
 *
 * - `BOARDS_WAIT_AFTER_MS` after the board fell behind, by when a job its save started has said
 *   whether it waits;
 * - as long again after a wait's time has passed, by when the run queued for it has said whether
 *   it waits again;
 * - when the page is looked at again, and at no time while it is hidden.
 *
 * An answer that says what the last one did sets nothing going: a board falling behind costs its
 * read and one more, a wait one after its time, and a look one. The timer to a wait's passing is
 * the label's as well: it draws the page again then, which nothing else did, so "5:10 PM" stood on
 * the label after 5:10 for as long as nothing else drew the page.
 */
export const useBoardsWait = (
  behind: boolean,
  heardAt: string | null,
  reader: () => Promise<LiveReader | null>,
  now: () => string
): string | null => {
  const [until, setUntil] = useState<string | null>(null);
  const [asked, ask] = useReducer(next, 0);
  const [passed, pass] = useReducer(next, 0);
  useEffect(() => {
    if (!behind) return;
    let alive = true;
    void readBoardsWait(reader).then((read) => {
      if (alive) setUntil(read);
    });
    return () => {
      alive = false;
    };
  }, [behind, heardAt, reader, asked]);
  useEffect(() => {
    if (!behind) return;
    const left = until === null ? 0 : Date.parse(until) - Date.parse(now());
    const look = () => {
      if (document.visibilityState === "visible") ask();
    };
    // One timer: to the time's passing while it is to come, and from there (run again by `passed`)
    // to the asking. A timer holds 2^31 ms at most and fires at once past that, so a month's wait
    // is taken in steps; one that fires early finds time left and is set again.
    const timer =
      left > 0 ? setTimeout(pass, Math.min(left, 2e9)) : setTimeout(look, BOARDS_WAIT_AFTER_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [behind, until, now, passed]);
  return until;
};
