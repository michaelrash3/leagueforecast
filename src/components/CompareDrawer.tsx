import { useId, useMemo, useRef } from "react";
import { dialogKeyDown, useEscape, useFocusTrap } from "../hooks/useFocusTrap";
import { formatGoldPct } from "../lib/standingsView";
import { displayName, recordText } from "../lib/format";
import type { GameLog, Matchup, PitchMode, TeamWithProjection } from "../lib/types";
import { isFinal, parseNumber } from "../lib/util";

const compareSelectId = "compare-with-select";

type Props = {
  left: TeamWithProjection;
  right: TeamWithProjection;
  allTeams: TeamWithProjection[];
  matchups: Matchup[];
  logs: Record<string, GameLog>;
  /**
   * True when the league records the final score and nothing else. The rest of
   * the box score's rows would then compare a season-long 0.0 against a
   * season-long 0.0, so they are left out rather than shown as a fake dead heat.
   */
  runsOnly: boolean;
  /**
   * Whether the league has a cut line, the only format whose Gold Odds tell two
   * teams apart: where every team makes the bracket every team reads 100%, and
   * with no postseason every team reads 0%. The row is left out without one, as
   * the team panel leaves out its Gold %.
   */
  hasCutLine: boolean;
  /**
   * Kid pitch writes down walks and errors where machine and coach pitch write
   * down strikeouts (the score form's boxes, `GamesView`), so in kid pitch the
   * strikeout rows, 0.0 against 0.0, give way to the walk and error rows the
   * team panel shows.
   */
  pitchMode: PitchMode;
  /** Whether kid-pitch games record errors; without them Errors/Game is 0.0 against 0.0. */
  trackErrors: boolean;
  onClose: () => void;
  onPickRight: (id: string) => void;
};

type StatRow = { label: string; left: string; right: string; better?: "left" | "right" | "tie" };

const fmt = (n: number, digits = 1) => (Number.isFinite(n) ? n.toFixed(digits) : "—");

export function CompareDrawer({
  left,
  right,
  allTeams,
  matchups,
  logs,
  runsOnly,
  hasCutLine,
  pitchMode,
  trackErrors,
  onClose,
  onPickRight,
}: Props) {
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  useFocusTrap(true, ref as React.RefObject<HTMLElement>);
  useEscape(true, onClose);

  const headToHead = useMemo(() => {
    let leftW = 0;
    let rightW = 0;
    let ties = 0;
    const meetings: string[] = [];
    matchups.forEach((game) => {
      const log = logs[game.id];
      if (!log || !isFinal(log)) return;
      const involves =
        (game.away === left.id && game.home === right.id) ||
        (game.away === right.id && game.home === left.id);
      if (!involves) return;
      const awayRuns = parseNumber(log.awayRuns);
      const homeRuns = parseNumber(log.homeRuns);
      meetings.push(
        `${displayName(allTeams.find((t) => t.id === game.away)?.name || game.away)} ${awayRuns}, ${displayName(
          allTeams.find((t) => t.id === game.home)?.name || game.home
        )} ${homeRuns}`
      );
      if (awayRuns === homeRuns) {
        ties += 1;
      } else {
        const awayWon = awayRuns > homeRuns;
        if ((awayWon && game.away === left.id) || (!awayWon && game.home === left.id)) {
          leftW += 1;
        } else {
          rightW += 1;
        }
      }
    });
    return { leftW, rightW, ties, meetings };
  }, [matchups, logs, left.id, right.id, allTeams]);

  const commonOpponents = useMemo(() => {
    const leftOpps = new Set<string>();
    const rightOpps = new Set<string>();
    matchups.forEach((game) => {
      const log = logs[game.id];
      if (!log || !isFinal(log)) return;
      if (game.away === left.id) leftOpps.add(game.home);
      if (game.home === left.id) leftOpps.add(game.away);
      if (game.away === right.id) rightOpps.add(game.home);
      if (game.home === right.id) rightOpps.add(game.away);
    });
    const common = [...leftOpps].filter((id) => rightOpps.has(id));
    return common.map((id) => allTeams.find((t) => t.id === id)?.name || id).map(displayName);
  }, [matchups, logs, left.id, right.id, allTeams]);

  const rows: StatRow[] = useMemo(() => {
    const compare = (l: number, r: number, higherBetter = true): "left" | "right" | "tie" => {
      if (l === r) return "tie";
      const leftBetter = higherBetter ? l > r : l < r;
      return leftBetter ? "left" : "right";
    };
    // The walks a team's own hitters drew, as the team panel's BB/Game reads them, not those its
    // pitchers gave up; and the errors made in its field, fewer being better.
    const leftWalks = left.walksReceivedPerGame ?? 0;
    const rightWalks = right.walksReceivedPerGame ?? 0;
    const leftErrors = left.errorsPerGame ?? 0;
    const rightErrors = right.errorsPerGame ?? 0;
    const pitchModeRows: StatRow[] =
      pitchMode === "player"
        ? [
            {
              label: "BB/Game",
              left: fmt(leftWalks),
              right: fmt(rightWalks),
              better: compare(leftWalks, rightWalks),
            },
            ...(trackErrors
              ? [
                  {
                    label: "Errors/Game",
                    left: fmt(leftErrors),
                    right: fmt(rightErrors),
                    better: compare(leftErrors, rightErrors, false),
                  },
                ]
              : []),
          ]
        : [
            {
              label: "K/Game (batting)",
              left: fmt(left.kpg),
              right: fmt(right.kpg),
              better: compare(left.kpg, right.kpg, false),
            },
            {
              label: "Opp K/Game",
              left: fmt(left.oppKpg),
              right: fmt(right.oppKpg),
              better: compare(left.oppKpg, right.oppKpg),
            },
          ];
    return [
      { label: "Record", left: recordText(left), right: recordText(right) },
      {
        label: "Win %",
        left: fmt(left.pct * 100, 0) + "%",
        right: fmt(right.pct * 100, 0) + "%",
        better: compare(left.pct, right.pct),
      },
      {
        label: "Run Diff",
        left: (left.runDiff > 0 ? "+" : "") + left.runDiff,
        right: (right.runDiff > 0 ? "+" : "") + right.runDiff,
        better: compare(left.runDiff, right.runDiff),
      },
      {
        label: "Runs/Game",
        left: fmt(left.rsg),
        right: fmt(right.rsg),
        better: compare(left.rsg, right.rsg),
      },
      {
        label: "Runs Allowed/Game",
        left: fmt(left.rag),
        right: fmt(right.rag),
        better: compare(left.rag, right.rag, false),
      },
      ...(runsOnly
        ? []
        : [
            {
              label: "Hits/Game",
              left: fmt(left.hpg),
              right: fmt(right.hpg),
              better: compare(left.hpg, right.hpg),
            },
            ...pitchModeRows,
          ]),
      ...(hasCutLine
        ? [
            {
              label: "Gold Odds",
              // As Standings and the Forecast write the same odds: "99%+", never a "100%" that
              // only a clinch has earned, and "<1%" for a chance that rounds to none.
              left: formatGoldPct(left),
              right: formatGoldPct(right),
              better: compare(left.goldPct, right.goldPct),
            },
          ]
        : []),
      {
        label: "Current Seed",
        left: `#${left.rank}`,
        right: `#${right.rank}`,
        better: compare(left.rank ?? 99, right.rank ?? 99, false),
      },
      {
        label: "Projected Seed",
        left: `#${left.projectedRank}`,
        right: `#${right.projectedRank}`,
        better: compare(left.projectedRank, right.projectedRank, false),
      },
    ];
  }, [left, right, runsOnly, hasCutLine, pitchMode, trackErrors]);

  const tone = (which: "left" | "right" | "tie" | undefined, side: "left" | "right") => {
    if (which === "tie" || which === undefined) return "text-slate-700 dark:text-slate-200";
    return which === side
      ? "text-emerald-700 font-black dark:text-emerald-400"
      : "text-slate-500 dark:text-slate-400";
  };

  return (
    <div
      className="fixed inset-0 z-55 flex justify-end bg-slate-950/40 p-3"
      role="presentation"
      onClick={onClose}
    >
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <aside
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="h-full w-full max-w-md overflow-y-auto rounded-lg bg-white p-5 shadow-2xl outline-hidden sm:max-w-2xl sm:p-6 md:max-w-3xl dark:bg-slate-900"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={dialogKeyDown(onClose)}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Compare
            </div>
            <h2
              id={titleId}
              className="mt-1 text-xl font-black leading-tight tracking-tight text-slate-950 sm:text-2xl dark:text-slate-100"
            >
              {displayName(left.name)} <span className="text-slate-400">vs</span>{" "}
              {displayName(right.name)}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Close
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <label
            htmlFor={compareSelectId}
            className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
          >
            Compare with
          </label>
          <select
            id={compareSelectId}
            value={right.id}
            onChange={(event) => onPickRight(event.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold outline-hidden dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
            aria-label="Compare with another team"
          >
            {allTeams
              .filter((team) => team.id !== left.id)
              .map((team) => (
                <option key={team.id} value={team.id}>
                  {displayName(team.name)}
                </option>
              ))}
          </select>
        </div>

        <div className="mt-6 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800 dark:text-slate-400">
              <tr>
                <th className="px-2 py-2 sm:px-4">Metric</th>
                <th className="px-2 py-2 text-right sm:px-4">{displayName(left.name)}</th>
                <th className="px-2 py-2 text-right sm:px-4">{displayName(right.name)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((row) => (
                <tr key={row.label}>
                  <td className="px-2 py-2 font-bold text-slate-600 sm:px-4 dark:text-slate-300">
                    {row.label}
                  </td>
                  <td className={`px-2 py-2 text-right sm:px-4 ${tone(row.better, "left")}`}>
                    {row.left}
                  </td>
                  <td className={`px-2 py-2 text-right sm:px-4 ${tone(row.better, "right")}`}>
                    {row.right}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800">
          <h3 className="font-black tracking-tight text-slate-950 dark:text-slate-100">
            Head-to-Head
          </h3>
          {headToHead.meetings.length === 0 ? (
            <p className="mt-2 text-sm font-bold text-slate-500 dark:text-slate-400">
              These two teams have not played yet.
            </p>
          ) : (
            <>
              <p className="mt-2 text-sm font-bold text-slate-700 dark:text-slate-200">
                {(() => {
                  const total = headToHead.leftW + headToHead.rightW + headToHead.ties;
                  if (total === 1) {
                    if (headToHead.ties === 1) {
                      return `${displayName(left.name)} and ${displayName(right.name)} have played once — a tie.`;
                    }
                    const winner = headToHead.leftW === 1 ? left : right;
                    return `${displayName(winner.name)} won the only meeting so far.`;
                  }
                  const leftLeads = headToHead.leftW > headToHead.rightW;
                  const rightLeads = headToHead.rightW > headToHead.leftW;
                  const leadLine = leftLeads
                    ? `${displayName(left.name)} lead the series ${headToHead.leftW}–${headToHead.rightW}`
                    : rightLeads
                      ? `${displayName(right.name)} lead the series ${headToHead.rightW}–${headToHead.leftW}`
                      : `Series tied ${headToHead.leftW}–${headToHead.rightW}`;
                  const tieLine = headToHead.ties
                    ? ` (${headToHead.ties} tie${headToHead.ties === 1 ? "" : "s"})`
                    : "";
                  return `${leadLine}${tieLine}.`;
                })()}
              </p>
              <ul className="mt-2 space-y-1 text-xs font-bold text-slate-600 dark:text-slate-300">
                {headToHead.meetings.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="mt-4 rounded-lg border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-700 dark:bg-slate-900">
          <h3 className="font-black tracking-tight text-slate-950 dark:text-slate-100">
            Common Opponents Played
          </h3>
          <p className="mt-2 text-sm font-bold text-slate-700 dark:text-slate-200">
            {commonOpponents.length === 0 ? "No shared opponents yet." : commonOpponents.join(", ")}
          </p>
        </section>
      </aside>
    </div>
  );
}
