import type { FirestoreRestDocuments } from "../cloud/firestoreRest";
import { coerceRebuildTask, type RebuildTask } from "./rebuildPlan";

export const REBUILD_JOB_CONTROL = "ops/rebuildJob";

/** Why a rebuild job was deferred: a reserve the ledger refused, or the budget its run used up. */
export type DeferralReason = "busy" | "failing" | "day-cap" | "month-cap" | "budget";
const DEFERRAL_REASONS: readonly string[] = ["busy", "failing", "day-cap", "month-cap", "budget"];

/** The detail a deferral writes (`rebuildJob.ts`), which `deferralReason` reads back. */
export const deferralDetail = (why: DeferralReason, until: Date): string =>
  `Waiting for ${why}; queued for ${until.toISOString()}`;

/** The reason a deferral's detail names, or null for a detail this build did not write. */
export const deferralReason = (detail: unknown): DeferralReason | null => {
  const named = typeof detail === "string" ? /^Waiting for ([a-z-]+);/.exec(detail)?.[1] : null;
  return named && DEFERRAL_REASONS.includes(named) ? (named as DeferralReason) : null;
};
export const REBUILD_JOB_LEASE_MS = 90_000;
type Control = {
  format: 1;
  generation: number;
  task: RebuildTask | null;
  owner: string | null;
  until: number;
  state: string;
  deferredUntil?: string;
  heartbeatAt?: string;
  detail?: string;
  /** The last owner the job was taken over from, its lease run out (`lapsedFrom`, `lapsedOwner`). */
  lapsed?: unknown;
};

/**
 * An owner whose lease ran out with the job still in its name, and when that lease ended: one that
 * was killed, since an owner that ends any other way hands the job back first (`complete`, `defer`,
 * `release`). A live owner renews every ten seconds and stops itself after seventy without a
 * renewal, so by `until`, ninety seconds after its last, it had stopped working whichever it was.
 * That is the one thing known of how long a killed run lasted, and what its reservation is settled
 * by (`settleLostJob`).
 */
export type LapsedOwner = { owner: string; until: number };

/** The lapsed owner a control document names, or null where it names none this build reads. */
export const lapsedOwner = (control: { lapsed?: unknown }): LapsedOwner | null => {
  const raw = control.lapsed;
  if (typeof raw !== "object" || raw === null) return null;
  const { owner, until } = raw as { owner?: unknown; until?: unknown };
  return typeof owner === "string" && owner !== "" && typeof until === "number" && until > 0
    ? { owner, until }
    : null;
};
/**
 * The owner a new hold takes the job from, where that owner never handed it back: kept, with when
 * its lease ended, for the ledger to settle the run it left open by. A launcher's hold names no
 * run, and so does no owner at all. Kept by whichever writes over the dead owner first: the job's
 * claim, for Cloud Run's retry of the killed attempt, or a launcher's request, for a job a save
 * starts once the lease is over. Kept only by the claim, the second lost the record (the claim
 * found a launcher's hold and nothing to settle), and that job read the dead run as still going.
 */
const lapsedFrom = (current: Control): { lapsed?: LapsedOwner } =>
  current.owner !== null && current.owner !== "launching"
    ? { lapsed: { owner: current.owner, until: current.until } }
    : {};
const controlOf = (raw: Record<string, unknown> | undefined): Control => {
  if (!raw) return { format: 1, generation: 0, task: null, owner: null, until: 0, state: "new" };
  if (
    raw.format !== 1 ||
    !Number.isSafeInteger(raw.generation) ||
    Number(raw.generation) < 0 ||
    !(raw.owner === null || typeof raw.owner === "string") ||
    !Number.isFinite(raw.until)
  )
    throw new Error("The rebuild job's control document cannot be read.");
  return { ...raw, task: coerceRebuildTask(raw.task) } as Control;
};

/** One CAS document prevents missed requests while a worker finishes or a launcher starts it. */
export const rebuildJobControl = (
  docs: Pick<FirestoreRestDocuments, "readAt" | "replace">,
  now: () => number = Date.now
) => {
  const change = async <T>(
    step: (current: Control) => { next?: Control; answer: T }
  ): Promise<T> => {
    for (let n = 0; n < 12; n++) {
      const at = await docs.readAt(REBUILD_JOB_CONTROL);
      const { next, answer } = step(controlOf(at?.fields));
      if (!next || (await docs.replace(REBUILD_JOB_CONTROL, next, at?.token ?? null)))
        return answer;
    }
    throw new Error("The rebuild job's control document kept changing.");
  };
  return {
    request: (task: RebuildTask) =>
      change((current) => {
        const active = current.owner !== null && current.until > now();
        const deferred = Date.parse(current.deferredUntil ?? "") > now();
        return {
          next: {
            ...current,
            generation: current.generation + 1,
            task,
            ...(!active && !deferred
              ? {
                  ...lapsedFrom(current),
                  owner: "launching",
                  until: now() + REBUILD_JOB_LEASE_MS,
                  state: "queued",
                }
              : {}),
          },
          answer: !active && !deferred,
        };
      }),
    claim: (owner: string) =>
      change((current) => {
        if (
          !current.task ||
          Date.parse(current.deferredUntil ?? "") > now() ||
          (current.owner !== null && current.owner !== "launching" && current.until > now())
        )
          return { answer: null };
        const next = {
          ...current,
          ...lapsedFrom(current),
          owner,
          until: now() + REBUILD_JOB_LEASE_MS,
          state: "starting",
        };
        return { next, answer: next };
      }),
    read: async () => controlOf((await docs.readAt(REBUILD_JOB_CONTROL))?.fields),
    renew: (owner: string, detail?: string) =>
      change((current) => {
        if (current.owner !== owner || current.until <= now()) return { answer: false };
        return {
          next: {
            ...current,
            until: now() + REBUILD_JOB_LEASE_MS,
            heartbeatAt: new Date(now()).toISOString(),
            ...(detail ? { detail } : {}),
            state: "running",
          },
          answer: true,
        };
      }),
    complete: (owner: string, generation: number) =>
      change((current) => {
        if (current.owner !== owner || current.generation !== generation) return { answer: false };
        return {
          next: { ...current, owner: null, until: 0, state: "done", deferredUntil: "" },
          answer: true,
        };
      }),
    defer: (owner: string, until: Date, detail: string) =>
      change((current) => {
        if (current.owner !== owner) return { answer: false };
        return {
          next: {
            ...current,
            owner: null,
            until: 0,
            state: "deferred",
            deferredUntil: until.toISOString(),
            detail,
          },
          answer: true,
        };
      }),
    /**
     * The deferral lifted, where no worker holds the job: for a launcher that finds the budget the
     * deferral waited on has room again (`requestRebuildJob`). False where there was none to lift.
     */
    undefer: () =>
      change((current) => {
        if (
          !(Date.parse(current.deferredUntil ?? "") > now()) ||
          (current.owner !== null && current.until > now())
        )
          return { answer: false };
        return { next: { ...current, deferredUntil: "", state: "waiting" }, answer: true };
      }),
    release: (owner: string) =>
      change((current) => {
        if (current.owner !== owner) return { answer: false };
        return { next: { ...current, owner: null, until: 0, state: "waiting" }, answer: true };
      }),
  };
};
