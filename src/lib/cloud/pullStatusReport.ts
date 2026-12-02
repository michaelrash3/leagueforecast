import type { PullJob } from "./pullJobs";

/**
 * The lines `scripts/pullStatus.ts` prints of the pulls in the cloud (docs/data/cloud-pulls.md,
 * "Pulls in the cloud: seeing where each one is"): each job as its document says, the queue its
 * legs wait in and the tasks waiting there, and what `startPull` and `runPull` logged. It runs
 * where the log is public, so a job's id is cut to its first six characters, which is enough to
 * tell the jobs of a day apart and too little to address one, and any address not a Google service
 * account's is taken out of whatever Google says: a refusal can name the account it refused.
 * Nothing about a team is printed either: a structured line loses its `teamId`, `url` and
 * `bodyPreview` fields at any depth, and any text loses a GameChanger address and anything shaped
 * like a team's id. The import job used to log a sample team per failure reason, with the address
 * it asked and the start of the body that came back, and lines it logged then can still be in the
 * window this reads.
 */

/** A pull's id anywhere in a text, cut short; addresses not of a service account, taken out. */
export const masked = (text: string): string =>
  text
    .replace(/\b([0-9a-f]{6})[0-9a-f]{26}\b/g, "$1…")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (address) =>
      address.endsWith(".gserviceaccount.com") ? address : "(an address)"
    );

/** A GameChanger address, which names a team in its path, with its scheme or without. */
const GC_ADDRESS = /\b(?:https?:\/\/)?[\w.-]*\bgc\.com\/[^\s"'<>)]*/gi;

/** A twelve-character URL-safe token standing alone, the shape of a GameChanger team id. */
const ID_TOKEN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{12}(?![A-Za-z0-9_-])/g;

/**
 * Whether such a token is likely an id rather than a word: it has a digit, or a capital past its
 * first letter. "import-retry", "unrecognized" and "Organization" stay; "gK5JSTKGwRYz" goes. An id
 * of lowercase letters alone would stay too: were ids twelve characters drawn at random from the
 * sixty-four URL-safe ones, about one id in ten thousand would be of that kind, reckoned and not
 * measured.
 */
const idLike = (token: string): boolean => /\d/.test(token) || /[A-Z]/.test(token.slice(1));

/** `text` masked, with any GameChanger address and anything shaped like a team's id taken out. */
export const scrubbed = (text: string): string =>
  masked(text)
    .replace(GC_ADDRESS, "(a GameChanger address)")
    .replace(ID_TOKEN, (token) => (idLike(token) ? "(an id)" : token));

/** At most `max` characters of `text`, scrubbed. */
export const clipped = (text: string, max = 400): string => {
  const plain = scrubbed(text.replace(/\s+/g, " ").trim());
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
};

/** Fields of a structured log line that name a team, or say what GameChanger sent about one. */
const TEAM_FIELDS = new Set(["teamId", "url", "bodyPreview"]);

/**
 * When the time `iso` is from `nowMs`, in minutes: "12 min ago", or "in 10 min" for one still to
 * come (a task waiting out its backoff is due later, and that is not the same as one due now), or
 * a word when it is not a time.
 */
export const fromNow = (iso: string | undefined, nowMs: number): string => {
  const then = iso === undefined ? Number.NaN : Date.parse(iso);
  if (!Number.isFinite(then)) return "never";
  const minutes = Math.round((nowMs - then) / 60_000);
  if (minutes <= -1) return `in ${-minutes} min`;
  return minutes < 1 ? "just now" : `${minutes} min ago`;
};

const count = (value: number): string => value.toLocaleString("en-US");

/** One job: what it pulls, where it is, when it was made and last written, and why it failed. */
export const jobLine = (jobId: string, job: PullJob, nowMs: number): string => {
  const what = job.rota
    ? `Refresh now (${count(job.list.teams)} teams)`
    : `list of ${count(job.list.teams)} teams${job.refresh ? ", every one again" : ""}`;
  const where =
    job.status === "running" && job.stage === "fetching"
      ? `running, asking GameChanger: ${count(job.progress.done)} of ${count(job.progress.total)}, ${count(job.progress.failed)} unanswered`
      : job.status === "running"
        ? `running, ${job.stage}`
        : job.status;
  const parts = [
    `${masked(jobId)} ${what}: ${where}`,
    `part ${Math.min(job.legsDone + 1, job.legs)} of ${job.legs} (${job.legsDone} done)`,
    ...(job.stopAsked ? ["stop asked"] : []),
    /*
     * A member's device writes a job's first copy, and the rules ask only its format and state of
     * it, so these three are whatever text that device sent. Printed as it came, a "created at"
     * holding line breaks, a name and an address went into this public log whole, past the
     * scrubbing every other field here gets, and a line of it beginning "::" is a command to the
     * runner. So they are clipped like the rest: one line, addresses and ids taken out.
     */
    `made ${clipped(job.createdAt, 40)} (${fromNow(job.createdAt, nowMs)})`,
    job.updatedAt === job.createdAt
      ? "never written since"
      : `last written ${clipped(job.updatedAt, 40)} (${fromNow(job.updatedAt, nowMs)})`,
    `${count(job.tally.filed)} filed, ${count(job.tally.gamesAdded)} games added`,
    ...(job.pipeline
      ? [
          `${count(job.tally.answered)} downloaded and checkpointed`,
          `heartbeat ${fromNow(job.heartbeatAt, nowMs)}`,
          `progress ${fromNow(job.progressAt, nowMs)}`,
          ...(job.detail ? [clipped(job.detail)] : []),
        ]
      : []),
    ...(job.end ? [`last leg ended ${clipped(job.end, 40)}`] : []),
    ...(job.error ? [`error: ${clipped(job.error)}`] : []),
  ];
  return parts.join("; ");
};

/** A queue as Cloud Tasks describes it: the part of it read here. */
export type QueueInfo = {
  name?: string;
  state?: string;
  rateLimits?: { maxConcurrentDispatches?: number; maxDispatchesPerSecond?: number };
  retryConfig?: { maxAttempts?: number; minBackoff?: string; maxBackoff?: string };
  stats?: {
    tasksCount?: string;
    oldestEstimatedArrivalTime?: string;
    executedLastMinuteCount?: string;
    concurrentDispatchesCount?: string;
  };
};

/** A queue: whether it runs, how many at once, its tries, and what waits in it. */
export const queueLine = (queue: QueueInfo, nowMs: number): string => {
  const name = queue.name?.split("/").pop() ?? "(unnamed)";
  const stats = queue.stats;
  return [
    `Queue ${name}: ${queue.state ?? "state unknown"}`,
    `${queue.rateLimits?.maxConcurrentDispatches ?? "?"} at a time`,
    `${queue.retryConfig?.maxAttempts ?? "?"} tries, ${queue.retryConfig?.minBackoff ?? "?"} to ${queue.retryConfig?.maxBackoff ?? "?"} apart`,
    ...(stats
      ? [
          `${stats.tasksCount ?? "0"} tasks in it`,
          `${stats.concurrentDispatchesCount ?? "0"} running now`,
          `${stats.executedLastMinuteCount ?? "0"} run in the last minute`,
          ...(stats.oldestEstimatedArrivalTime
            ? [`oldest due ${fromNow(stats.oldestEstimatedArrivalTime, nowMs)}`]
            : []),
        ]
      : []),
  ].join("; ");
};

type Attempt = {
  dispatchTime?: string;
  responseTime?: string;
  responseStatus?: { code?: number; message?: string };
};

/** A task as Cloud Tasks describes it, with its attempts (`responseView=FULL`). */
export type TaskInfo = {
  name?: string;
  createTime?: string;
  scheduleTime?: string;
  dispatchCount?: number;
  responseCount?: number;
  firstAttempt?: Attempt;
  lastAttempt?: Attempt;
};

const attemptOf = (attempt: Attempt | undefined, nowMs: number): string => {
  if (!attempt?.dispatchTime) return "none";
  const answer = attempt.responseTime
    ? `answered ${fromNow(attempt.responseTime, nowMs)}${
        attempt.responseStatus
          ? ` with code ${attempt.responseStatus.code ?? 0}${attempt.responseStatus.message ? ` (${clipped(attempt.responseStatus.message, 200)})` : ""}`
          : ""
      }`
    : "no answer yet";
  return `sent ${fromNow(attempt.dispatchTime, nowMs)}, ${answer}`;
};

/** A task: whose leg it is, when it was made and is due, how often it was sent, and the last try. */
export const taskLine = (task: TaskInfo, nowMs: number): string =>
  [
    `Task ${masked(task.name?.split("/").pop() ?? "(unnamed)")}`,
    `made ${fromNow(task.createTime, nowMs)}`,
    `due ${fromNow(task.scheduleTime, nowMs)}`,
    `sent ${task.dispatchCount ?? 0} times, answered ${task.responseCount ?? 0}`,
    `last try: ${attemptOf(task.lastAttempt, nowMs)}`,
  ].join("; ");

/** A log entry as Cloud Logging lists it: the part of it read here. */
export type LogEntry = {
  timestamp?: string;
  severity?: string;
  logName?: string;
  resource?: { type?: string; labels?: Record<string, string> };
  textPayload?: string;
  jsonPayload?: Record<string, unknown>;
  httpRequest?: { status?: number; latency?: string; requestMethod?: string };
  /** An audit entry's: what was done to the function or queue, and how it ended. */
  protoPayload?: { methodName?: string; status?: { code?: number; message?: string } };
};

/**
 * One log entry: when, how bad, from which function, and what it said. A request's entry gives
 * only its method, answer and time taken, never who sent it or from where; an audit entry, only
 * what was done and how it ended, never by whom.
 */
export const logLine = (entry: LogEntry): string => {
  const from =
    entry.resource?.labels?.service_name ??
    entry.resource?.labels?.queue_id ??
    entry.resource?.type ??
    "?";
  const head = `${entry.timestamp ?? "?"} ${entry.severity ?? "DEFAULT"} ${from}`;
  if (entry.httpRequest) {
    const { requestMethod, status, latency } = entry.httpRequest;
    const said = entry.textPayload ? `: ${clipped(entry.textPayload, 300)}` : "";
    return `${head} request ${requestMethod ?? "?"} answered ${status ?? "?"} after ${latency ?? "?"}${said}`;
  }
  if (entry.textPayload !== undefined) return `${head}: ${clipped(entry.textPayload)}`;
  if (entry.jsonPayload) {
    const { message, ...rest } = entry.jsonPayload;
    const words = typeof message === "string" ? message : "";
    const more =
      Object.keys(rest).length > 0
        ? ` ${JSON.stringify(rest, (key: string, value: unknown) => (TEAM_FIELDS.has(key) ? undefined : value))}`
        : "";
    return `${head}: ${clipped(`${words}${more}`)}`;
  }
  if (entry.protoPayload?.methodName) {
    const { methodName, status } = entry.protoPayload;
    const ended = status?.code
      ? `, refused with code ${status.code}${status.message ? ` (${clipped(status.message, 300)})` : ""}`
      : "";
    return `${head}: ${methodName}${ended}`;
  }
  return head;
};
