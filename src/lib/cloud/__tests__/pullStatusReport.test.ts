import { describe, expect, it } from "vitest";
import { newPullJob } from "../pullJobs";
import {
  clipped,
  jobLine,
  logLine,
  masked,
  fromNow,
  queueLine,
  taskLine,
} from "../pullStatusReport";

const ID = "0123456789abcdef0123456789abcdef";
const NOW = Date.parse("2026-10-11T05:00:00Z");

const job = newPullJob({
  legTeams: 25_000,
  list: { hash: "h", teams: 9270, pieces: 1 },
  seasonYears: [2027],
  timeZone: "America/New_York",
  device: "Phone",
  now: "2026-10-11T04:20:00Z",
  refresh: true,
});
delete job.pipeline;

describe("masked", () => {
  it("cuts a pull's id to six characters wherever it sits, a task's name included", () => {
    expect(masked(`Leg 0 of pull ${ID}: done`)).toBe("Leg 0 of pull 012345…: done");
    expect(masked(`queues/runPull/tasks/${ID}-0`)).toBe("queues/runPull/tasks/012345…-0");
    const other = "fedcba9876543210fedcba9876543210";
    expect(masked(`${ID} then ${other}`)).toBe("012345… then fedcba…");
  });

  it("takes out an address unless it is a Google service account's", () => {
    expect(masked("refused coach.name@example.com here")).toBe("refused (an address) here");
    const account = "live-runner@league-forecast-youth.iam.gserviceaccount.com";
    expect(masked(`denied to ${account}`)).toBe(`denied to ${account}`);
  });

  it("leaves a longer hash whole", () => {
    const hash = "ab".repeat(32);
    expect(masked(hash)).toBe(hash);
  });
});

describe("clipped", () => {
  it("keeps a long text to its limit and folds its whitespace", () => {
    expect(clipped("a\n  b")).toBe("a b");
    const long = clipped("x".repeat(500));
    expect(long).toHaveLength(400);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("fromNow", () => {
  it("says minutes ago, minutes to come, just now, or never", () => {
    expect(fromNow("2026-10-11T04:20:00Z", NOW)).toBe("40 min ago");
    expect(fromNow("2026-10-11T04:59:50Z", NOW)).toBe("just now");
    expect(fromNow(undefined, NOW)).toBe("never");
    // A task waiting out its backoff is due later, not now.
    expect(fromNow("2026-10-11T05:10:00Z", NOW)).toBe("in 10 min");
    expect(fromNow("2026-10-11T05:00:20Z", NOW)).toBe("just now");
  });
});

describe("jobLine", () => {
  it("says a job never written since it was made", () => {
    expect(jobLine(ID, job, NOW)).toBe(
      "012345… list of 9,270 teams, every one again: queued; part 1 of 1 (0 done); " +
        "made 2026-10-11T04:20:00Z (40 min ago); never written since; 0 filed, 0 games added"
    );
  });

  /*
   * A job's first copy is written by a member's device, and the rules ask only its format and its
   * state, so its times and its end are whatever text was sent. They were printed as they came,
   * into a log anyone can read, past the scrubbing every other field gets.
   */
  it("prints a job's times and end on one line, with addresses and ids taken out", () => {
    const line = jobLine(
      ID,
      {
        ...job,
        createdAt:
          "2026-11-30\n::error title=Deploy key leaked::Rotate it\nJane Doe, jane@example.com",
        updatedAt: `2026-11-30 ${ID}`,
        end: "failed\n::notice::hello" as typeof job.end,
      },
      NOW
    );
    expect(line).not.toMatch(/\n/);
    expect(line).not.toContain("jane@example.com");
    expect(line).not.toContain(ID);
    expect(line.split("\n").some((one) => one.startsWith("::"))).toBe(false);
    // Each is cut to forty characters as well.
    expect(line).toContain("made 2026-11-30 ::error title=Deploy key lea… (never)");
  });

  it("says a running job's stage, its stop, when it was last written and its error", () => {
    const line = jobLine(
      ID,
      {
        ...job,
        status: "running",
        stage: "fetching",
        stopAsked: true,
        progress: { done: 1200, total: 9270, failed: 3 },
        updatedAt: "2026-10-11T04:30:00Z",
        error: `The pull's worker stopped (exit 1) on ${ID}.`,
      },
      NOW
    );
    expect(line).toContain("running, asking GameChanger: 1,200 of 9,270, 3 unanswered");
    expect(line).toContain("stop asked");
    expect(line).toContain("last written 2026-10-11T04:30:00Z (30 min ago)");
    expect(line).toContain("error: The pull's worker stopped (exit 1) on 012345….");
  });
});

describe("queueLine and taskLine", () => {
  it("say a queue's state, limits and what waits in it", () => {
    expect(
      queueLine(
        {
          name: "projects/p/locations/us-central1/queues/runPull",
          state: "RUNNING",
          rateLimits: { maxConcurrentDispatches: 1 },
          retryConfig: { maxAttempts: 3, minBackoff: "120s", maxBackoff: "3600s" },
          stats: { tasksCount: "2", concurrentDispatchesCount: "1" },
        },
        NOW
      )
    ).toBe(
      "Queue runPull: RUNNING; 1 at a time; 3 tries, 120s to 3600s apart; 2 tasks in it; " +
        "1 running now; 0 run in the last minute"
    );
  });

  it("says a task's tries and how the last was answered", () => {
    expect(
      taskLine(
        {
          name: `projects/p/locations/us-central1/queues/runPull/tasks/${ID}-0`,
          createTime: "2026-10-11T04:20:00Z",
          scheduleTime: "2026-10-11T04:58:00Z",
          dispatchCount: 2,
          responseCount: 1,
          lastAttempt: {
            dispatchTime: "2026-10-11T04:40:00Z",
            responseTime: "2026-10-11T04:50:00Z",
            responseStatus: { code: 13, message: "Internal" },
          },
        },
        NOW
      )
    ).toBe(
      "Task 012345…-0; made 40 min ago; due 2 min ago; sent 2 times, answered 1; " +
        "last try: sent 20 min ago, answered 10 min ago with code 13 (Internal)"
    );
  });
});

describe("logLine", () => {
  const at = {
    timestamp: "2026-10-11T04:21:00Z",
    resource: { labels: { service_name: "runpull" } },
  };

  it("says a request's method, answer and time, and never who sent it", () => {
    expect(
      logLine({
        ...at,
        severity: "ERROR",
        httpRequest: { requestMethod: "POST", status: 500, latency: "1800s" },
      })
    ).toBe("2026-10-11T04:21:00Z ERROR runpull request POST answered 500 after 1800s");
  });

  it("says a structured line's message and fields, masked", () => {
    expect(
      logLine({
        ...at,
        severity: "INFO",
        jsonPayload: { message: "startPull", kind: "list", status: "queued", job: ID },
      })
    ).toBe(
      '2026-10-11T04:21:00Z INFO runpull: startPull {"kind":"list","status":"queued","job":"012345…"}'
    );
  });

  it("says what an audit entry did and how it ended, and never by whom", () => {
    expect(
      logLine({
        ...at,
        severity: "NOTICE",
        protoPayload: {
          methodName: "google.cloud.run.v2.Services.UpdateService",
          status: { code: 7, message: "Permission denied for coach@example.com" },
        },
      })
    ).toBe(
      "2026-10-11T04:21:00Z NOTICE runpull: google.cloud.run.v2.Services.UpdateService, " +
        "refused with code 7 (Permission denied for (an address))"
    );
    expect(logLine({ ...at, severity: "NOTICE", protoPayload: { methodName: "CreateTask" } })).toBe(
      "2026-10-11T04:21:00Z NOTICE runpull: CreateTask"
    );
  });

  it("says a text line, masked", () => {
    expect(logLine({ ...at, severity: "ERROR", textPayload: `Leg 0 of pull ${ID}: failed` })).toBe(
      "2026-10-11T04:21:00Z ERROR runpull: Leg 0 of pull 012345…: failed"
    );
  });

  /*
   * The workflow's log is public, as the repository is. The import job logged a sample team per
   * failure reason, with the GameChanger address it asked and the start of the body that came
   * back, and this printed them whole. Its entries from before are still in the window read.
   */
  it("drops a team's id, address and body from a structured line, at any depth", () => {
    const line = logLine({
      timestamp: "2026-10-13T02:00:00Z",
      severity: "WARNING",
      resource: { type: "cloud_run_job" },
      jsonPayload: {
        event: "import-download-failures",
        jobId: ID,
        batch: 3,
        skipped: 41,
        reasons: { throttled: 40, "upstream-error": 1 },
        samples: [
          {
            teamId: "gK5JSTKGwRYz",
            error: {
              ok: false,
              reason: "upstream-error",
              message: "GameChanger answered the profile request with HTTP 400.",
              diagnostics: {
                url: "https://api.team-manager.gc.com/public/teams/bears-baseball-10u",
                status: 400,
                bodyPreview: '{"name":"Bears Baseball 10U","coach":"Avery Stubmore"}',
              },
            },
          },
        ],
      },
    });
    expect(line).toBe(
      '2026-10-13T02:00:00Z WARNING cloud_run_job: {"event":"import-download-failures","jobId":"012345…",' +
        '"batch":3,"skipped":41,"reasons":{"throttled":40,"upstream-error":1},"samples":[{"error":' +
        '{"ok":false,"reason":"upstream-error","message":"GameChanger answered the profile request with HTTP 400.",' +
        '"diagnostics":{"status":400}}}]}'
    );
  });

  it("takes out anything shaped like a team's id, and any GameChanger address, from any text", () => {
    expect(
      logLine({
        ...at,
        severity: "ERROR",
        textPayload:
          "https://proxy.example.invalid/gcTeam answered without a result for gK5JSTKGwRYz; see web.gc.com/teams/bears-baseball-10u",
      })
    ).toBe(
      "2026-10-11T04:21:00Z ERROR runpull: https://proxy.example.invalid/gcTeam answered without a result for (an id); see (a GameChanger address)"
    );
    // Words of twelve letters, a step's name and a time stay as they were.
    expect(clipped("import-retry Organization successfully at 2026-10-11T04:21:00Z")).toBe(
      "import-retry Organization successfully at 2026-10-11T04:21:00Z"
    );
    expect(clipped("teams Ab12Cd34Ef56 and gcACES000001 and zjvVkYnqLrf0")).toBe(
      "teams (an id) and (an id) and (an id)"
    );
  });
});
