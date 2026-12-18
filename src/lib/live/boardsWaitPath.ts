/**
 * Where the rebuild job says how long the boards wait (`boardsWait.ts`), named once for the job
 * that writes it (`functions/src/rebuildJob.ts`) and the browser that reads it (`firebaseCloud.ts`),
 * as `closedLevelPath.ts` is and for its reasons: a module of its own, importing nothing, so the
 * cloud's chunk takes in the name alone, and the writer and the reader cannot drift apart.
 */
export const BOARDS_WAIT_PATH = "live/boardsWait";
