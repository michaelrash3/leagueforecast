import { shiftIsoDay } from "../date";
import type { LapsedOwner } from "./rebuildJobControl";
import { reserveRun, runCost, settleRun, type Ledger, type ReserveRefusal } from "./rebuildLedger";
import { REBUILD_SIZE } from "./rebuildWorkerProtocol";

export const REBUILD_JOB_MAX_S = 7200;
export const REBUILD_JOB_CLEANUP_S = 120;
export const REBUILD_JOB_MIN_S = 180;

/** Reserve only within the owner's existing caps; the job has no five-minute request deadline. */
export const reserveRebuildJob = (ledger: Ledger | null, day: string, at: string, by: string) => {
  const daySeconds = ledger
    ? Math.floor(
        (ledger.caps.dayGiBs - (ledger.day === day ? ledger.dayGiBs : 0)) / REBUILD_SIZE.gib
      )
    : 0;
  const month = day.slice(0, 7);
  const monthSeconds = ledger
    ? Math.floor(
        Math.min(
          (ledger.caps.monthGiBs - (ledger.month === month ? ledger.monthGiBs : 0)) /
            REBUILD_SIZE.gib,
          (ledger.caps.monthVcpuS - (ledger.month === month ? ledger.monthVcpuS : 0)) /
            REBUILD_SIZE.cpu
        )
      )
    : 0;
  const spanS = Math.max(REBUILD_JOB_MIN_S, Math.min(REBUILD_JOB_MAX_S, daySeconds, monthSeconds));
  const answer = reserveRun(ledger, day, at, {
    ceiling: runCost(spanS, REBUILD_SIZE),
    spanS,
    task: "ranking-rebuild",
    by,
    engine: "job-v1",
  });
  return {
    ...answer,
    ...(!answer.ok && answer.why === "day-cap" && monthSeconds < REBUILD_JOB_MIN_S
      ? { why: "month-cap" as const }
      : {}),
    spanS,
    limiting: monthSeconds <= daySeconds ? "month-cap" : "day-cap",
  };
};

/**
 * What a killed job may have been billed for before the reservation it left open, and so is added
 * to the time that reservation was held: the start-up its metering counts (`REBUILD_STARTUP_S`, 20
 * s), the ninety seconds a retry may have waited for the lease of the attempt before it
 * (`REBUILD_JOB_LEASE_MS`), and the claim and the reads between, which take seconds and have ten.
 */
export const REBUILD_JOB_LOST_SLACK_S = 120;

/**
 * The ledger once the run a killed job left open is settled by what is known of it, or null where
 * the open run is not that job's (nothing is then written).
 *
 * A job reserves all the day has left, up to two hours, so that it may run that long. Killed (the
 * instance out of memory, or taken away), it settles nothing, and the next reserve left the whole
 * reservation charged, as `reserveRun` does for a run that never settled: the day then stood at its
 * cap, the job that found it deferred to New York's next midnight, and every job after it until
 * then. With the default caps that is a day's 10,000 GiB-seconds charged for a run that may have
 * lasted a minute.
 *
 * The job's lease says how long it can have lasted: `lapsed.until`, by which it had stopped
 * (`LapsedOwner`). So it is charged from its reservation to then and `REBUILD_JOB_LOST_SLACK_S`
 * more, at least the minute Cloud Run bills and at most what it reserved, and counted as the
 * failure it was. That errs over what it spent, as the ledger does everywhere, by two minutes
 * rather than by the rest of the day.
 */
export const settleLostJob = (
  ledger: Ledger | null,
  lapsed: LapsedOwner,
  today: string
): Ledger | null => {
  const open = ledger?.open;
  if (!ledger || !open || open.by !== lapsed.owner) return null;
  const held = Math.max(0, (lapsed.until - Date.parse(open.at)) / 1000);
  const most = runCost(Math.max(60, held + REBUILD_JOB_LOST_SLACK_S), REBUILD_SIZE);
  return settleRun(ledger, {
    at: open.at,
    by: open.by,
    used: {
      gibs: Math.min(open.cost.gibs, most.gibs),
      vcpuS: Math.min(open.cost.vcpuS, most.vcpuS),
    },
    failed: true,
    today,
    endedAt: new Date(Math.max(lapsed.until, Date.parse(open.at))).toISOString(),
  });
};

const newYorkMidnight = (day: string): number => {
  const target = Date.parse(`${day}T00:00:00Z`);
  let at = target;
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  for (let n = 0; n < 3; n++) {
    const parts = Object.fromEntries(
      format.formatToParts(at).map(({ type, value }) => [type, value])
    );
    const local = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second)
    );
    const delta = target - local;
    at += delta;
    if (delta === 0) break;
  }
  return at;
};

/** Budget refusals queue themselves again; no new save is needed to restart ranking updates. */
export const rebuildRetryAt = (
  why: ReserveRefusal | "budget",
  day: string,
  nowMs: number,
  ledger?: Ledger | null
): Date => {
  if (why === "busy")
    return new Date(
      Math.max(
        nowMs + 60_000,
        Date.parse(ledger?.open?.until ?? "") || Date.parse(ledger?.open?.at ?? "") + 320_000 || 0
      )
    );
  const next =
    why === "month-cap"
      ? `${new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 1)).toISOString().slice(0, 10)}`
      : shiftIsoDay(day, 1);
  return new Date(newYorkMidnight(next) + 60_000);
};
