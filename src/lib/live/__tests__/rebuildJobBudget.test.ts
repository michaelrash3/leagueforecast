import { describe, expect, it } from "vitest";
import { coerceLedger, reserveRun, runCost, settleRun } from "../rebuildLedger";
import {
  REBUILD_JOB_LOST_SLACK_S,
  rebuildRetryAt,
  reserveRebuildJob,
  settleLostJob,
} from "../rebuildJobBudget";
import { REBUILD_SIZE } from "../rebuildWorkerProtocol";

const DAY = "2026-10-13";
const AT = "2026-10-13T17:00:00Z";
const ledger = (more = {}) =>
  coerceLedger({ on: true, mode: "live", day: DAY, month: "2026-10", ...more })!;

describe("the durable rebuild's compute reservation", () => {
  it("runs beyond 270 seconds within the existing budget and blocks overlapping workers", () => {
    const reserved = reserveRebuildJob(ledger(), DAY, AT, "job-one");
    expect(reserved.ok).toBe(true);
    if (!reserved.ok) throw new Error("not reserved");
    expect(reserved.spanS).toBe(1250);
    expect(reserved.next.dayGiBs).toBe(10000);
    const later = new Date(Date.parse(AT) + 600000).toISOString();
    expect(reserveRun(reserved.next, DAY, later)).toMatchObject({ ok: false, why: "busy" });
    expect(coerceLedger(reserved.next)).toEqual(reserved.next);
    const done = settleRun(reserved.next, {
      at: AT,
      by: "job-one",
      used: runCost(600, REBUILD_SIZE),
      failed: false,
      today: DAY,
      endedAt: later,
    })!;
    expect(done).toMatchObject({
      dayGiBs: 4800,
      monthGiBs: 4800,
      monthVcpuS: 1200,
      failures: 0,
      open: null,
    });
    expect(done.caps).toEqual(ledger().caps);
  });
  it("clears the old timeout pause once without resetting compute spent or clearing new failures", () => {
    const old = ledger({ dayGiBs: 6500, monthGiBs: 20000, failures: 3, pausedDay: DAY });
    const migrated = reserveRebuildJob(old, DAY, AT, "job");
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) throw new Error("not reserved");
    expect(migrated.next).toMatchObject({
      engine: "job-v1",
      failures: 0,
      pausedDay: null,
      dayGiBs: 9996,
    });
    expect(migrated.next.caps).toEqual(old.caps);
    const paused = ledger({ engine: "job-v1", failures: 3, pausedDay: DAY });
    expect(reserveRebuildJob(paused, DAY, AT, "job")).toMatchObject({ ok: false, why: "failing" });
  });
  it("respects daily and monthly headroom, and clears no switch", () => {
    expect(reserveRebuildJob(ledger({ dayGiBs: 9900 }), DAY, AT, "job")).toMatchObject({
      ok: false,
      why: "day-cap",
    });
    expect(reserveRebuildJob(ledger({ monthVcpuS: 29900 }), DAY, AT, "job")).toMatchObject({
      ok: false,
      why: "month-cap",
    });
    expect(reserveRebuildJob(ledger({ on: false }), DAY, AT, "job")).toMatchObject({
      ok: false,
      why: "off",
    });
    const limited = reserveRebuildJob(ledger({ monthVcpuS: 29400 }), DAY, AT, "job");
    expect(limited.spanS).toBe(300);
    expect(limited.limiting).toBe("month-cap");
  });
  it("accounts for an interruption without treating saved, deferred work as a failed run", () => {
    const first = reserveRebuildJob(ledger({ engine: "job-v1", failures: 2 }), DAY, AT, "job");
    if (!first.ok) throw new Error("not reserved");
    const deferred = settleRun(first.next, {
      at: AT,
      by: "job",
      used: runCost(400, REBUILD_SIZE),
      failed: null,
      today: DAY,
      endedAt: AT,
    });
    expect(deferred).toMatchObject({ failures: 2, pausedDay: null, dayGiBs: 3200, open: null });
    const actualFailure = settleRun(first.next, {
      at: AT,
      by: "job",
      used: runCost(400, REBUILD_SIZE),
      failed: true,
      today: DAY,
      endedAt: AT,
    });
    expect(actualFailure).toMatchObject({ failures: 3, pausedDay: DAY });
  });
  it("charges a killed job to the end of its lease, not the day it reserved", () => {
    const reserved = reserveRebuildJob(ledger({ engine: "job-v1" }), DAY, AT, "killed");
    if (!reserved.ok) throw new Error("not reserved");
    // The whole day is reserved, and a job killed a minute in settles none of it.
    expect(reserved.next).toMatchObject({ dayGiBs: 10000, open: { by: "killed" } });
    const afterReservation = new Date(Date.parse(AT) + 1251_000).toISOString();
    // What that left before: busy to the reservation's end, then the day's cap until midnight.
    expect(reserveRebuildJob(reserved.next, DAY, AT, "next")).toMatchObject({ why: "busy" });
    expect(reserveRebuildJob(reserved.next, DAY, afterReservation, "next")).toMatchObject({
      ok: false,
      why: "day-cap",
    });
    // Killed sixty seconds in, its last renewal at fifty: the lease ended at a hundred and forty.
    const lapsed = { owner: "killed", until: Date.parse(AT) + 140_000 };
    const settled = settleLostJob(reserved.next, lapsed, DAY)!;
    const seconds = 140 + REBUILD_JOB_LOST_SLACK_S;
    expect(settled).toMatchObject({
      open: null,
      dayGiBs: seconds * REBUILD_SIZE.gib,
      monthGiBs: seconds * REBUILD_SIZE.gib,
      monthVcpuS: seconds * REBUILD_SIZE.cpu,
      failures: 1,
      dayFailed: 1,
      lastEndedAt: new Date(lapsed.until).toISOString(),
    });
    const next = reserveRebuildJob(settled, DAY, new Date(lapsed.until).toISOString(), "next");
    expect(next.ok).toBe(true);
    expect(next.spanS).toBe(1250 - seconds);
  });
  it("never charges a killed job more than it reserved, nor less than Cloud Run's minute, nor another's run", () => {
    const tight = reserveRebuildJob(ledger({ engine: "job-v1", dayGiBs: 8400 }), DAY, AT, "killed");
    if (!tight.ok) throw new Error("not reserved");
    expect(tight.spanS).toBe(200);
    // Two hundred seconds reserved, and a lease that ran five minutes on: the reservation stands.
    expect(
      settleLostJob(tight.next, { owner: "killed", until: Date.parse(AT) + 300_000 }, DAY)
    ).toMatchObject({ dayGiBs: 10000, open: null, failures: 1 });
    // A lease that ended before the reservation was made says nothing of it but the slack.
    expect(
      settleLostJob(tight.next, { owner: "killed", until: Date.parse(AT) - 5_000 }, DAY)
    ).toMatchObject({
      dayGiBs: 8400 + REBUILD_JOB_LOST_SLACK_S * REBUILD_SIZE.gib,
      lastEndedAt: new Date(AT).toISOString(),
    });
    expect(settleLostJob(tight.next, { owner: "another", until: Date.parse(AT) }, DAY)).toBeNull();
    expect(settleLostJob(ledger(), { owner: "killed", until: Date.parse(AT) }, DAY)).toBeNull();
    expect(settleLostJob(null, { owner: "killed", until: Date.parse(AT) }, DAY)).toBeNull();
  });
  it("queues itself at New York's next day or month, including both daylight-saving transitions", () => {
    expect(rebuildRetryAt("day-cap", DAY, Date.parse(AT)).toISOString()).toBe(
      "2026-10-14T04:01:00.000Z"
    );
    expect(rebuildRetryAt("month-cap", DAY, Date.parse(AT)).toISOString()).toBe(
      "2026-11-01T04:01:00.000Z"
    );
    expect(
      rebuildRetryAt("day-cap", "2026-11-01", Date.parse("2026-11-01T12:00:00Z")).toISOString()
    ).toBe("2026-11-02T05:01:00.000Z");
    expect(
      rebuildRetryAt("day-cap", "2026-03-07", Date.parse("2026-03-07T12:00:00Z")).toISOString()
    ).toBe("2026-03-08T05:01:00.000Z");
  });
});
