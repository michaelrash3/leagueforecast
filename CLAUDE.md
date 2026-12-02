# League Forecast

Browser-first youth-baseball app: League Standings (one league's season, standings and a Monte
Carlo forecast) and Team Rankings (a nationwide pool pulled from GameChanger, rated with a
ridge-regularised least-squares fit). React 19, Vite, TypeScript strict, Tailwind 4, Vitest.
Data lives in the browser (localStorage and IndexedDB) and, signed in, in one Firestore cloud
copy; Vercel serves the static site and the server side is Firebase functions (`functions/`,
`server/`).
`README.md` is the map of the design documents in `docs/`, one per area; read the one for whatever
you touch. Each keeps the headings it had in the README, so a reference to a section by its heading
names the document it is in.

## Commands

The gate, and what a change must pass before it is pushed. Here the steps run one after another;
CI runs the same steps as parallel jobs, the unit tests in four slices whose coverage is merged
and held to the same thresholds (`.github/workflows/ci.yml`):

```sh
npm run format:check && npm run lint && npm run typecheck && npm run test:coverage && npm run build && npm run bundle:check
```

- One test file: `npx vitest run src/lib/__tests__/sim.test.ts`
- End to end (needs a build first): `npm run build && npm run test:e2e`
- Format everything: `npm run format`

Tests are two Vitest projects: `*.test.ts` run in Node, `*.test.tsx` in jsdom.

## Layout

- `src/lib/` pure logic. `sim.ts` the forecast, `teamRankings.ts` the rating, `teamRankingsCompact.ts`
  the storage codec and the readers of a stored pool, `teamRankingsStorage.ts` the cache in front
  of IndexedDB, `ratingRecency.ts` how old games are weighed.
- `src/workers/` one file per worker plus a pure `*Protocol.ts` beside it holding what crosses the
  port and what the worker does with it; the protocol is what gets tested.
- `src/hooks/` worker lifecycles and app state slices. `src/components/` the views, split into
  `league/` and `teamRankings/`.
- `scripts/` research tools, run with Node's type stripping (`npm run recency:sweep`).

## Conventions

- Pin, then change. Before touching a numeric path, snapshot its output in a test; the change must
  match to the digit unless it is meant to move the number, and then the commit says so.
- A new guard test is verified by breaking the code it guards and watching it fail.
- A test on dated data is given its day (a `today` argument, or a faked `Date`). Whatever reads the
  clock for "has this been played" or "which season is on" moves a pin when the calendar passes one
  of the fixture's dates: four tests did, the first on 15 November 2026 with nothing changed.
- Identity, not digests, for "did the input change": arrays are new exactly when the data is.
- No `any`, no `@ts-ignore`, no `TODO`; `noUncheckedIndexedAccess` is on.
- Comments explain why, in prose, and say what was measured when a number is claimed.
- Commit messages are prose paragraphs: what changed, why, and what proves it.
- Branches are named after Major League Baseball greats, past and present: last name only,
  lowercase, under the usual prefix — `rash/mays`, `rash/clemente`, `rash/ohtani`. Pick a name not
  already used by a branch or a merged pull request. A session whose branch the web harness named
  keeps that generated name rather than being renamed underneath an open pull request.

## Pull requests

A session merges its own pull request without asking, once the pull request is clean. Clean is all
of these, on the commit at its head:

- The gate above passed before the push, and every CI job on the pull request is green. Green
  means the jobs ran: a head with no CI run at all is not clean, though nothing on it is failing.
  GitHub dropped the event that starts them for #551 in its Actions outage of 2 December 2026, and
  the pull request sat two and a half hours with a finished review and no run. Wait the outage out
  rather than close and reopen the pull request or push a commit with nothing in it; if the event
  is gone for good, the next commit with a reason of its own starts the jobs.
- The Codex review has finished, not merely started, and reports no finding left open. It runs when
  a pull request is opened for review, so open it ready rather than as a draft; two were merged
  seconds after opening on 2 December 2026, before the review had ended, and were only found clean
  afterwards.
- A finding is checked against the code first. A real one is fixed with a test that fails without
  the fix, answered on its thread with the commit, and resolved; then `@codex review` asks for the
  review again, and the merge waits for that one too.

Merge with a merge commit, naming the head commit the checks ran on, so that a push in between
stops the merge. Then see the runs the merge starts on `main` through to green: a merge that
touches `src/lib/` deploys the Firebase functions (`.github/workflows/firebase.yml`).

This covers only pull requests the session opened. Dependabot's and anyone else's are left for the
owner, as are the repository's settings, its secrets and what each workflow may reach.

## On Claude Code on the web

`.claude/hooks/session-start.sh` installs dependencies. A Chromium for Playwright is preinstalled
at `$PLAYWRIGHT_BROWSERS_PATH`; never run `playwright install` here. The deployed site is
`https://leagueforecast.vercel.app`. Whether `curl` reaches it depends on the network the session's
environment allows: on 12 November 2026 it answered 200 with its headers, where an earlier
environment's proxy returned 403 and no header could be checked. A pull request's preview is behind
Vercel's sign-in either way.
