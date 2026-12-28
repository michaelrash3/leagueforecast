import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coerceLedger } from "../rebuildLedger";
import { rebuildJobControl, REBUILD_JOB_CONTROL } from "../rebuildJobControl";
import type { RebuildTask } from "../rebuildPlan";
declare const process: {
  uptime: () => number;
  exitCode?: number;
  env: Record<string, string | undefined>;
};

const runtime = vi.hoisted(() => {
  const values = new Map<string, Record<string, unknown>>();
  const versions = new Map<string, number>();
  return {
    values,
    versions,
    runs: 0,
    killed: 0,
    duration: 310000,
    fail: false,
    newSave: false,
    enqueue: vi.fn(async () => {}),
    // The documents the job reads and writes, and a launcher standing beside it in a test.
    docs: {
      readAt: async (path: string) =>
        values.has(path)
          ? {
              fields: structuredClone(values.get(path)!),
              token: String(versions.get(path) ?? 0),
            }
          : null,
      replace: async (path: string, fields: Record<string, unknown>, token: string | null) => {
        if (token !== (values.has(path) ? String(versions.get(path) ?? 0) : null)) return false;
        values.set(path, structuredClone(fields));
        versions.set(path, (versions.get(path) ?? 0) + 1);
        return true;
      },
    },
  };
});
vi.mock("../../../../functions/src/pullAccess", () => ({
  restAccess: () => ({}),
  enqueueRebuild: runtime.enqueue,
}));
vi.mock("../../cloud/firestoreRest", () => ({ firestoreRestDocuments: () => runtime.docs }));
vi.mock("node:worker_threads", () => ({
  Worker: class {
    listeners = new Map<string, Set<(value: unknown) => void>>();
    on(kind: string, fn: (value: unknown) => void) {
      const set = this.listeners.get(kind) ?? new Set();
      set.add(fn);
      this.listeners.set(kind, set);
    }
    once(kind: string, fn: (value: unknown) => void) {
      this.on(kind, fn);
    }
    off(kind: string, fn: (value: unknown) => void) {
      this.listeners.get(kind)?.delete(fn);
    }
    emit(kind: string, value: unknown) {
      for (const fn of this.listeners.get(kind) ?? []) fn(value);
    }
    postMessage(request: { id: number }) {
      runtime.runs++;
      const run = runtime.runs;
      setTimeout(() => {
        if (runtime.newSave && run === 1) {
          const current = runtime.values.get("ops/rebuildJob")!;
          runtime.values.set("ops/rebuildJob", {
            ...current,
            generation: Number(current.generation) + 1,
          });
          runtime.versions.set("ops/rebuildJob", (runtime.versions.get("ops/rebuildJob") ?? 0) + 1);
        }
        this.emit(
          "message",
          runtime.fail
            ? { kind: "failed", id: request.id, error: "Worker ran out of memory" }
            : {
                kind: "ran",
                id: request.id,
                result: { end: "published", retryable: false, tries: 1 },
              }
        );
      }, runtime.duration);
    }
    async terminate() {
      runtime.killed++;
      this.emit("exit", 0);
    }
  },
}));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-13T17:00:00Z"));
  vi.spyOn(process, "uptime").mockReturnValue(2);
  vi.spyOn(console, "log").mockImplementation(() => {});
  runtime.values.clear();
  runtime.versions.clear();
  runtime.enqueue.mockClear();
  runtime.runs = 0;
  runtime.killed = 0;
  runtime.duration = 310000;
  runtime.fail = false;
  runtime.newSave = false;
  runtime.values.set(REBUILD_JOB_CONTROL, {
    format: 1,
    generation: 1,
    owner: "launching",
    until: Date.now() + 90000,
    state: "queued",
    task: { copy: "copy", kind: "edit", window: 1, savedAt: new Date().toISOString() },
  });
  runtime.values.set("ops/rebuild", {
    on: true,
    mode: "live",
    day: "2026-10-13",
    month: "2026-10",
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  process.exitCode = 0;
  delete process.env.CLOUD_RUN_TASK_ATTEMPT;
});

/**
 * A job killed with its run open: the day it reserved at `at` still charged, and open for the 1,250
 * s that reserved, and the job still in its name until `leaseUntil`, ninety seconds after its last
 * renewal.
 */
const killedJob = (leaseUntil: number, at = "2026-10-13T16:50:00.000Z") => {
  runtime.values.set(REBUILD_JOB_CONTROL, {
    ...runtime.values.get(REBUILD_JOB_CONTROL)!,
    owner: "killed",
    until: leaseUntil,
    state: "running",
  });
  runtime.values.set("ops/rebuild", {
    on: true,
    mode: "live",
    engine: "job-v1",
    day: "2026-10-13",
    month: "2026-10",
    dayGiBs: 10000,
    dayRuns: 1,
    monthGiBs: 10000,
    monthVcpuS: 2500,
    monthRuns: 1,
    open: {
      at,
      day: "2026-10-13",
      cost: { gibs: 10000, vcpuS: 2500 },
      task: "ranking-rebuild",
      by: "killed",
      until: new Date(Date.parse(at) + 1250_000).toISOString(),
    },
  });
};

/**
 * A save's launcher asking for the job, as `requestRebuildJob` does once it finds the boards
 * behind: true where it took the job and would start one.
 */
const launcherAsks = () => {
  const task: RebuildTask = {
    copy: "copy",
    kind: "edit",
    window: 1,
    savedAt: new Date().toISOString(),
  };
  return rebuildJobControl(runtime.docs).request(task);
};

// Keep Node's runtime entry out of the browser typecheck; it is checked with its Node types too.
const start = () => import("../../../../functions/src/" + "rebuildJob.ts");

describe("the ranking job supervisor", () => {
  it("finishes a rebuild longer than the old 270-second limit while keeping its lease alive", async () => {
    const running = start();
    await vi.waitFor(() => expect(runtime.runs).toBe(1));
    await vi.advanceTimersByTimeAsync(311000);
    await running;
    expect(runtime.values.get(REBUILD_JOB_CONTROL)).toMatchObject({ state: "done", owner: null });
    expect(coerceLedger(runtime.values.get("ops/rebuild"))).toMatchObject({
      open: null,
      failures: 0,
      engine: "job-v1",
    });
    expect(runtime.enqueue).not.toHaveBeenCalled();
  });
  it("includes a save arriving during a rebuild before releasing the job", async () => {
    runtime.newSave = true;
    const running = start();
    await vi.waitFor(() => expect(runtime.runs).toBe(1));
    await vi.advanceTimersByTimeAsync(621000);
    await running;
    expect(runtime.runs).toBe(2);
    expect(runtime.values.get(REBUILD_JOB_CONTROL)).toMatchObject({ state: "done", generation: 2 });
    expect(coerceLedger(runtime.values.get("ops/rebuild"))!.dayGiBs).toBeLessThan(10000);
  });
  it("retains budget-limited work and queues it automatically without counting a failure", async () => {
    runtime.duration = 2000000;
    const running = start();
    await vi.waitFor(() => expect(runtime.runs).toBe(1));
    await vi.advanceTimersByTimeAsync(1250000);
    await running;
    expect(runtime.values.get(REBUILD_JOB_CONTROL)).toMatchObject({
      state: "deferred",
      deferredUntil: "2026-10-14T04:01:00.000Z",
    });
    expect(coerceLedger(runtime.values.get("ops/rebuild"))).toMatchObject({
      open: null,
      failures: 0,
    });
    expect(runtime.enqueue).toHaveBeenCalledTimes(1);
    expect(runtime.killed).toBeGreaterThan(0);
    // The wait is said where a member's device reads it, as well as on the control document.
    expect(runtime.values.get("live/boardsWait")).toMatchObject({
      format: 1,
      why: "day-cap",
      until: "2026-10-14T04:01:00.000Z",
    });
  });
  it("counts a real worker error and asks Cloud Run to retry from checkpoints", async () => {
    runtime.duration = 1000;
    runtime.fail = true;
    const running = start();
    await vi.waitFor(() => expect(runtime.runs).toBe(1));
    await vi.advanceTimersByTimeAsync(2000);
    await running;
    expect(coerceLedger(runtime.values.get("ops/rebuild"))).toMatchObject({
      open: null,
      failures: 1,
    });
    expect(process.exitCode).toBe(1);
    expect(coerceLedger(runtime.values.get("ops/rebuild"))!.dayGiBs).toBe(480);
  });
  it("runs after a killed job, charging that one to the end of its lease and not the day", async () => {
    killedJob(Date.parse("2026-10-13T16:52:20Z"));
    const running = start();
    await vi.waitFor(() => expect(runtime.runs).toBe(1));
    await vi.advanceTimersByTimeAsync(311000);
    await running;
    expect(runtime.values.get(REBUILD_JOB_CONTROL)).toMatchObject({ state: "done", owner: null });
    // Nothing was put off to the reservation's end, or to midnight.
    expect(runtime.enqueue).not.toHaveBeenCalled();
    const ledger = coerceLedger(runtime.values.get("ops/rebuild"))!;
    // The killed run: 140 s to its lease's end and the slack, at 8 GiB. This one: its 310 s, and
    // the 22 s its metering counts before them.
    expect(ledger).toMatchObject({ open: null, failures: 0, dayFailed: 1, dayRuns: 2 });
    expect(ledger.dayGiBs).toBe((140 + 120) * 8 + 332 * 8);
  });
  it("runs after a killed job when a save's launcher took the job first, the lost run still settled", async () => {
    // As it happens off a retry: the lease long over, a save's task asks (`requestRebuildJob`),
    // writes its own hold over the dead owner and starts the job, which claims over that hold.
    killedJob(Date.parse("2026-10-13T16:52:20Z"));
    expect(await launcherAsks()).toBe(true);
    expect(runtime.values.get(REBUILD_JOB_CONTROL)).toMatchObject({ owner: "launching" });
    const running = start();
    await vi.waitFor(() => expect(runtime.runs).toBe(1));
    await vi.advanceTimersByTimeAsync(311000);
    await running;
    expect(runtime.values.get(REBUILD_JOB_CONTROL)).toMatchObject({ state: "done", owner: null });
    // Not put off as busy to the dead reservation's end at 17:10:50, and no wait said for it.
    expect(runtime.enqueue).not.toHaveBeenCalled();
    expect(runtime.values.has("live/boardsWait")).toBe(false);
    const ledger = coerceLedger(runtime.values.get("ops/rebuild"))!;
    // As the job claiming straight from the dead owner: 140 s to its lease's end and the slack for
    // the killed run, this one's 310 s and the 22 s before them, and not the 10,000 reserved.
    expect(ledger).toMatchObject({ open: null, failures: 0, dayFailed: 1, dayRuns: 2 });
    expect(ledger.dayGiBs).toBe((140 + 120) * 8 + 332 * 8);
  });
  it("charges once an owner taken for dead that was alive, its own late settle writing nothing", async () => {
    // A job half a minute into its run, its lease read as over (as for one stalled past it) and a
    // save's launcher writing over it. The job that launch starts settles the run by that lease;
    // the first, alive after all, finds at its next renewal that the job is not its own and
    // settles what it used, which must not land on top.
    const first = start();
    await vi.waitFor(() => expect(runtime.runs).toBe(1));
    await vi.advanceTimersByTimeAsync(30_000);
    const reservedAt = Date.parse(coerceLedger(runtime.values.get("ops/rebuild"))!.open!.at);
    runtime.values.set(REBUILD_JOB_CONTROL, {
      ...runtime.values.get(REBUILD_JOB_CONTROL)!,
      until: reservedAt + 30_000,
    });
    runtime.versions.set(REBUILD_JOB_CONTROL, (runtime.versions.get(REBUILD_JOB_CONTROL) ?? 0) + 1);
    expect(await launcherAsks()).toBe(true);
    vi.resetModules();
    const second = start();
    await vi.waitFor(() => expect(runtime.runs).toBe(2));
    // The lost run, settled by the lease: its 30 s and the slack. The second job's is open on
    // all the day has left after it.
    const taken = coerceLedger(runtime.values.get("ops/rebuild"))!;
    expect(taken).toMatchObject({
      dayGiBs: 10000,
      dayFailed: 1,
      dayRuns: 2,
      open: { cost: { gibs: 10000 - (30 + 120) * 8 } },
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await first;
    // The first job's settle found the open run another's, said so, and changed nothing.
    expect(vi.mocked(console.log).mock.calls.join("\n")).toContain("rebuild-settle-error");
    expect(coerceLedger(runtime.values.get("ops/rebuild"))).toEqual(taken);
    await vi.advanceTimersByTimeAsync(311000);
    await second;
    expect(runtime.values.get(REBUILD_JOB_CONTROL)).toMatchObject({ state: "done", owner: null });
    const ledger = coerceLedger(runtime.values.get("ops/rebuild"))!;
    expect(ledger).toMatchObject({ open: null, dayFailed: 1, dayRuns: 2 });
    expect(ledger.dayGiBs).toBe((30 + 120) * 8 + 332 * 8);
  });
  it("waits out a killed attempt's lease when it is Cloud Run's retry, then runs", async () => {
    process.env.CLOUD_RUN_TASK_ATTEMPT = "1";
    // Killed at 17:00, half a minute into its run and ten seconds after it last renewed.
    killedJob(Date.now() + 80_000, "2026-10-13T16:59:30.000Z");
    const running = start();
    await vi.advanceTimersByTimeAsync(79_000);
    expect(runtime.runs).toBe(0);
    await vi.advanceTimersByTimeAsync(3_000);
    await vi.waitFor(() => expect(runtime.runs).toBe(1));
    await vi.advanceTimersByTimeAsync(311000);
    await running;
    expect(runtime.values.get(REBUILD_JOB_CONTROL)).toMatchObject({ state: "done", owner: null });
    const ledger = coerceLedger(runtime.values.get("ops/rebuild"))!;
    expect(ledger).toMatchObject({ open: null, dayFailed: 1, dayRuns: 2 });
    // The killed run: 110 s to its lease's end and the slack. This one: its 310 s, the 81 s it
    // waited and the 22 s before them.
    expect(ledger.dayGiBs).toBe((110 + 120) * 8 + 413 * 8);
    expect(runtime.enqueue).not.toHaveBeenCalled();
  });
  it("joins, as a retry, a job whose owner renewed its lease while it waited", async () => {
    process.env.CLOUD_RUN_TASK_ATTEMPT = "1";
    killedJob(Date.now() + 80_000);
    const running = start();
    await vi.advanceTimersByTimeAsync(60_000);
    runtime.values.set(REBUILD_JOB_CONTROL, {
      ...runtime.values.get(REBUILD_JOB_CONTROL)!,
      until: Date.now() + 90_000,
    });
    runtime.versions.set(REBUILD_JOB_CONTROL, (runtime.versions.get(REBUILD_JOB_CONTROL) ?? 0) + 1);
    await vi.advanceTimersByTimeAsync(30_000);
    await running;
    expect(runtime.runs).toBe(0);
    expect(runtime.values.get(REBUILD_JOB_CONTROL)).toMatchObject({ owner: "killed" });
    expect(coerceLedger(runtime.values.get("ops/rebuild"))!.open).toMatchObject({ by: "killed" });
  });
  it("joins at once, as a first attempt, a job another holds", async () => {
    killedJob(Date.now() + 80_000);
    await start();
    expect(runtime.runs).toBe(0);
    expect(runtime.values.get(REBUILD_JOB_CONTROL)).toMatchObject({ owner: "killed" });
  });
  it("stops cleanly when switched off, without an execution retry or a false failure", async () => {
    const running = start();
    await vi.waitFor(() => expect(runtime.runs).toBe(1));
    runtime.values.set("ops/rebuild", { ...runtime.values.get("ops/rebuild"), on: false });
    await vi.advanceTimersByTimeAsync(11000);
    await running;
    expect(process.exitCode ?? 0).toBe(0);
    expect(coerceLedger(runtime.values.get("ops/rebuild"))).toMatchObject({
      failures: 0,
      open: null,
    });
  });
  it("finishes under the new day's rankings when midnight falls during the first build", async () => {
    vi.setSystemTime(new Date("2026-10-14T03:58:00Z"));
    const running = start();
    await vi.waitFor(() => expect(runtime.runs).toBe(1));
    await vi.advanceTimersByTimeAsync(621000);
    await running;
    expect(runtime.runs).toBe(2);
    expect(runtime.values.get(REBUILD_JOB_CONTROL)).toMatchObject({ state: "done" });
  });
});
