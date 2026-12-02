/**
 * Every knob the league half has: how a season is shaped, how the model reads it, and the ways data
 * comes in and goes out.
 */
import React, { useId, useState } from "react";
import { agoLabel, daysSince } from "../../lib/date";
import { BACKUP_REMINDER_DAYS, lastBackupTakenAt } from "../../lib/lastBackup";
import { getActiveSeasonId, listSeasons } from "../../lib/storage";
import type { SummaryMode } from "../../lib/preferences";
import {
  TIEBREAKER_LABELS,
  type ModelAggression,
  type PitchMode,
  type PostseasonFormat,
  type RecapGrouping,
  type ScoreDetail,
  type Settings,
  type TiebreakerFactor,
} from "../../lib/types";
import { button as buttonClasses, card } from "../../styles/tokens";
import { SETTING_LIMITS, settingWithin } from "../../lib/validate";
import { PageHeader } from "../PageHeader";
import type { NotifyPrefs } from "../../lib/seasonDigest";
import { NotificationSettings } from "./NotificationSettings";
import { EditLock } from "./EditLock";
import { ReplacedBackupLine, type ReplacedBackupAccess } from "./ReplacedBackupLine";

/** The order the tiebreaker pickers offer, and the "none" they also allow. */
const TIEBREAKER_FACTORS: TiebreakerFactor[] = [
  "headToHead",
  "runDifferential",
  "runsAgainst",
  "runsFor",
];
type TiebreakerSelectValue = TiebreakerFactor | "none";

export function SettingsView({
  settings,
  setSettings,
  teamsCount,
  importCSV,
  importBackup,
  exportCSV,
  exportBackup,
  resetSeason,
  loadDemoSeason,
  summaryMode,
  onSummaryMode,
  notifyPrefs,
  onNotifyPrefs,
  followedName,
  onOpenCloud,
  replacedBackup,
}: {
  /** Opens the cloud copy's panel; absent while the cloud is off. */
  onOpenCloud?: () => void;
  /** What the last restore replaced, kept on this device (`ReplacedBackupLine`). */
  replacedBackup: ReplacedBackupAccess;
  settings: Settings;
  setSettings: React.Dispatch<React.SetStateAction<Settings>>;
  teamsCount: number;
  importCSV: (file: File) => void;
  importBackup: (file: File) => void;
  exportCSV: () => void;
  exportBackup: () => void;
  resetSeason: () => void;
  loadDemoSeason: () => void;
  summaryMode: SummaryMode;
  onSummaryMode: (mode: SummaryMode) => void;
  /** What this device is told of when the season changes elsewhere (2.6). */
  notifyPrefs: NotifyPrefs;
  onNotifyPrefs: (prefs: NotifyPrefs) => void;
  /** The team this browser follows, or null. */
  followedName: string | null;
}) {
  const seasonId = useId();
  /**
   * When the whole-browser backup was last downloaded; re-read after a download from this panel so
   * the line beside the button changes at once. The fact itself is in storage, written by the
   * export, not here.
   */
  const [lastBackupAt, setLastBackupAt] = useState(() => lastBackupTakenAt("league"));
  const backupOverdue = (daysSince(lastBackupAt) ?? Infinity) > BACKUP_REMINDER_DAYS;
  // Read on render: the settings on this panel are among the saves that touch it.
  const seasonUpdatedAt =
    listSeasons().find((season) => season.id === getActiveSeasonId())?.updatedAt ?? null;
  const cutoffId = useId();
  const postseasonId = useId();
  const trackErrorsId = useId();
  const winId = useId();
  const tieId = useId();
  const regularSeasonGamesId = useId();
  const scoreDetailId = useId();
  const maxRunDifferentialId = useId();
  const useScoutResultsId = useId();
  const pitchModeId = useId();
  const aggrId = useId();
  const recapId = useId();
  const tiebreakerId = useId();
  const updateTiebreaker = (index: number, value: TiebreakerSelectValue) => {
    setSettings((prev) => {
      const next: Array<TiebreakerFactor | undefined> = [...prev.tiebreakerOrder];
      next[index] = value === "none" ? undefined : value;
      return {
        ...prev,
        tiebreakerOrder: next.filter(
          (factor, factorIndex): factor is TiebreakerFactor =>
            factor !== undefined && next.indexOf(factor) === factorIndex
        ),
      };
    });
  };

  return (
    <section className="grid grid-cols-1 gap-6">
      <PageHeader title="Settings" />
      <div className={`${card} p-6`}>
        <EditLock>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <label htmlFor={seasonId} className="block">
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">Season</span>
              <input
                id={seasonId}
                value={settings.seasonLabel}
                onChange={(event) =>
                  setSettings((prev) => ({ ...prev, seasonLabel: event.target.value }))
                }
                placeholder="Spring 26"
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
              />
            </label>
            <label htmlFor={postseasonId} className="block">
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Postseason
              </span>
              <select
                id={postseasonId}
                value={settings.postseasonFormat}
                onChange={(event) =>
                  setSettings((prev) => ({
                    ...prev,
                    postseasonFormat: event.target.value as PostseasonFormat,
                  }))
                }
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
              >
                <option value="cut">Cut line — top teams make the bracket</option>
                <option value="all">Bracket, no cut — every team qualifies</option>
                <option value="none">No postseason — regular season only</option>
              </select>
              <span className="mt-1 block text-xs font-semibold text-slate-500 dark:text-slate-400">
                {settings.postseasonFormat === "cut"
                  ? "Standings show Gold odds, playoff status and the cut line."
                  : settings.postseasonFormat === "all"
                    ? "Everyone is seeded into the bracket, so there are no Gold odds or bubble."
                    : "Standings only. No bracket, Gold odds, clinching or magic numbers."}
              </span>
            </label>
            {settings.postseasonFormat === "cut" && (
              <label htmlFor={cutoffId} className="block">
                <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  Gold Cutoff
                </span>
                <input
                  id={cutoffId}
                  data-setting="goldCutoff"
                  type="number"
                  min={1}
                  max={Math.max(1, teamsCount)}
                  value={settings.goldCutoff}
                  onChange={(event) =>
                    setSettings((prev) => ({
                      ...prev,
                      // Held to the league's teams as well as the setting's own range.
                      goldCutoff: settingWithin(
                        Number(event.target.value),
                        {
                          ...SETTING_LIMITS.goldCutoff,
                          max: Math.min(SETTING_LIMITS.goldCutoff.max, Math.max(1, teamsCount)),
                        },
                        prev.goldCutoff
                      ),
                    }))
                  }
                  className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
                />
              </label>
            )}
            <label htmlFor={winId} className="block">
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Win Points
              </span>
              <input
                id={winId}
                type="number"
                step="0.5"
                min={SETTING_LIMITS.winPoints.min}
                max={SETTING_LIMITS.winPoints.max}
                value={settings.winPoints}
                onChange={(event) =>
                  setSettings((prev) => ({
                    ...prev,
                    winPoints: settingWithin(
                      Number(event.target.value),
                      SETTING_LIMITS.winPoints,
                      prev.winPoints
                    ),
                  }))
                }
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
              />
            </label>
            <label htmlFor={tieId} className="block">
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Tie Points
              </span>
              <input
                id={tieId}
                type="number"
                step="0.5"
                min={SETTING_LIMITS.tiePoints.min}
                max={SETTING_LIMITS.tiePoints.max}
                value={settings.tiePoints}
                onChange={(event) =>
                  setSettings((prev) => ({
                    ...prev,
                    tiePoints: settingWithin(
                      Number(event.target.value),
                      SETTING_LIMITS.tiePoints,
                      prev.tiePoints
                    ),
                  }))
                }
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
              />
            </label>
            <label htmlFor={regularSeasonGamesId} className="block">
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Regular Season Games / Team
              </span>
              <input
                id={regularSeasonGamesId}
                data-setting="regularSeasonGamesPerTeam"
                type="number"
                min={SETTING_LIMITS.regularSeasonGamesPerTeam.min}
                max={SETTING_LIMITS.regularSeasonGamesPerTeam.max}
                value={settings.regularSeasonGamesPerTeam}
                onChange={(event) =>
                  setSettings((prev) => ({
                    ...prev,
                    regularSeasonGamesPerTeam: settingWithin(
                      Number(event.target.value),
                      SETTING_LIMITS.regularSeasonGamesPerTeam,
                      prev.regularSeasonGamesPerTeam
                    ),
                  }))
                }
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
              />
            </label>

            <label htmlFor={scoreDetailId} className="block">
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Score Detail
              </span>
              <select
                id={scoreDetailId}
                value={settings.scoreDetail}
                onChange={(event) =>
                  setSettings((prev) => ({
                    ...prev,
                    scoreDetail: event.target.value as ScoreDetail,
                  }))
                }
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
              >
                <option value="runs">Runs only</option>
                <option value="full">Full box score</option>
              </select>
              <p className="mt-2 text-xs font-bold text-slate-500 dark:text-slate-400">
                Runs alone drive the standings, records and every projection; the full box score
                (hits, strikeouts, errors, walks) only adds the per-game stat pages.
              </p>
            </label>

            <label htmlFor={useScoutResultsId} className="block">
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Team Rankings results
              </span>
              <select
                id={useScoutResultsId}
                value={settings.useScoutResults ? "on" : "off"}
                onChange={(event) =>
                  setSettings((prev) => ({
                    ...prev,
                    useScoutResults: event.target.value === "on",
                  }))
                }
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
              >
                <option value="on">Count toward power ratings</option>
                <option value="off">League games only</option>
              </select>
              <p className="mt-2 text-xs font-bold text-slate-500 dark:text-slate-400">
                Tournament games logged in Team Rankings, for an age group that includes this
                season, sharpen this league&apos;s <strong>opponent-adjusted power ratings</strong>,
                the matchup analysis built on them, and — through those ratings — the Forecast
                board&apos;s game picks and the simulated season. They help most where the schedule
                is thin: two teams who never played each other become comparable through an opponent
                they both faced elsewhere. Records, standings and strength of schedule are always
                league-only.
              </p>
              <p className="mt-2 text-xs font-bold text-slate-500 dark:text-slate-400">
                Every forecast leans partly on the opponent-adjusted rating and partly on this
                league&apos;s own per-game runs, hits, walks and errors, weighted by how many games
                the rating rests on. On simulated seasons with known team strengths the rating
                deserved most of the weight: its spread matches real run margins, while the stats
                model&apos;s is about twice as wide. Switching this off leaves the rating in place
                but built from league games alone.
              </p>
            </label>

            <label htmlFor={maxRunDifferentialId} className="block">
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Max Run Differential
              </span>
              <select
                id={maxRunDifferentialId}
                value={settings.autoRunDiffCap ? "auto" : String(settings.maxRunDifferential)}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "auto") {
                    setSettings((prev) => ({ ...prev, autoRunDiffCap: true }));
                  } else {
                    setSettings((prev) => ({
                      ...prev,
                      autoRunDiffCap: false,
                      maxRunDifferential: Number(value),
                    }));
                  }
                }}
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
              >
                <option value="auto">Auto (by format)</option>
                {[8, 10].map((runs) => (
                  <option key={runs} value={String(runs)}>
                    {runs} runs
                  </option>
                ))}
                <option value="0">No cap</option>
              </select>
              <p className="mt-2 text-xs font-bold text-slate-500 dark:text-slate-400">
                The standings and their run-differential tiebreaker cap each game&apos;s margin at
                this amount. <strong>Auto</strong> uses 8 runs for machine/coach pitch (per-inning
                run limit) and 12 for player pitch (9U+ has no run limit). Power ratings and
                forecasts are not bound by the rule: they count each game&apos;s real margin, up to
                20 runs, which called real results better.
              </p>
            </label>

            <label htmlFor={pitchModeId} className="block">
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Pitch Format
              </span>
              <select
                id={pitchModeId}
                value={settings.pitchMode}
                onChange={(event) =>
                  setSettings((prev) => ({ ...prev, pitchMode: event.target.value as PitchMode }))
                }
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
              >
                <option value="machine">Machine Pitch</option>
                <option value="coach">Coach Pitch</option>
                <option value="player">Kid Pitch</option>
              </select>
              <p className="mt-2 text-xs font-bold text-slate-500 dark:text-slate-400">
                {settings.scoreDetail === "runs"
                  ? "The format still sets the automatic run-differential cap and shapes the model, even though runs-only entry is the same box either way."
                  : "Machine Pitch and Coach Pitch use R/H/K. Kid Pitch uses R/H/E/BB; BB means walks drawn by that team's hitters."}
              </p>
            </label>

            {/* Errors are a kid-pitch box-score column, so the choice only means
              something where both of those are true. */}
            {settings.scoreDetail === "full" && settings.pitchMode === "player" && (
              <label htmlFor={trackErrorsId} className="block">
                <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  Score Errors
                </span>
                <select
                  id={trackErrorsId}
                  value={settings.trackErrors ? "yes" : "no"}
                  onChange={(event) =>
                    setSettings((prev) => ({ ...prev, trackErrors: event.target.value === "yes" }))
                  }
                  className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
                >
                  <option value="yes">Yes — track fielding errors</option>
                  <option value="no">No — do not score errors</option>
                </select>
                <p className="mt-2 text-xs font-bold text-slate-500 dark:text-slate-400">
                  Turn this off if your league does not record errors. The E box disappears from
                  score entry and E/G drops out of the stat pages; already-entered errors are kept.
                </p>
              </label>
            )}

            <label htmlFor={aggrId} className="block">
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Model Aggression
              </span>
              <select
                id={aggrId}
                value={settings.modelAggression}
                onChange={(event) =>
                  setSettings((prev) => ({
                    ...prev,
                    modelAggression: event.target.value as ModelAggression,
                  }))
                }
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
              >
                <option value="Conservative">Conservative</option>
                <option value="Balanced">Balanced</option>
                <option value="Aggressive">Aggressive</option>
              </select>
            </label>
            <label htmlFor={recapId} className="block">
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Recap Grouping
              </span>
              <select
                id={recapId}
                value={settings.recapGrouping}
                onChange={(event) =>
                  setSettings((prev) => ({
                    ...prev,
                    recapGrouping: event.target.value as RecapGrouping,
                  }))
                }
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
              >
                <option value="game">Per Game</option>
                <option value="date">Per Date</option>
                <option value="week">Per Week (ending Sunday)</option>
              </select>
            </label>
            <fieldset
              className="rounded-lg border border-slate-300 p-4 dark:border-slate-600 md:col-span-2"
              aria-labelledby={tiebreakerId}
            >
              <legend
                id={tiebreakerId}
                className="px-1 text-sm font-bold text-slate-700 dark:text-slate-200"
              >
                League Tiebreaker Order
              </legend>
              <p className="mt-3 text-sm font-semibold text-slate-600 dark:text-slate-300">
                League points are applied first, then fewer losses. Head-to-head is only applied to
                two-team ties after those record checks.
              </p>
              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4">
                {[0, 1, 2, 3].map((index) => (
                  <label key={index} className="block">
                    <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Tie-break {index + 1}
                    </span>
                    <select
                      value={settings.tiebreakerOrder[index] ?? "none"}
                      onChange={(event) =>
                        updateTiebreaker(index, event.target.value as TiebreakerSelectValue)
                      }
                      className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-950 outline-hidden focus:border-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-white"
                      aria-label={`Tie-break ${index + 1}`}
                    >
                      <option value="none">None</option>
                      {TIEBREAKER_FACTORS.map((factor) => (
                        <option key={factor} value={factor}>
                          {TIEBREAKER_LABELS[factor]}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <div className="mt-4 flex flex-col gap-2 border-t border-slate-200 pt-4 dark:border-slate-700 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  Score tiebreak preset: Head-to-head → Avg Runs Allowed → Avg Run Differential
                  (capped at 8). League points and fewer losses still come first.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setSettings((prev) => ({
                      ...prev,
                      tiebreakerOrder: ["headToHead", "runsAgainst", "runDifferential"],
                      maxRunDifferential: 8,
                      autoRunDiffCap: false,
                      runDiffTiebreaker: true,
                    }))
                  }
                  className="shrink-0 rounded-lg bg-slate-950 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white shadow-xs hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
                >
                  Use USSSA preset
                </button>
              </div>
            </fieldset>
          </div>
        </EditLock>

        <div className="mt-8 rounded-lg border border-slate-200 bg-slate-50 p-5 dark:border-slate-700 dark:bg-slate-900">
          <h3 className="text-lg font-black tracking-tight text-slate-950 dark:text-slate-100">
            AI write-ups
          </h3>
          <p className="mt-2 text-xs font-bold text-slate-500 dark:text-slate-400">
            The league story, the forecast write-up and the scouting explanation are each written by
            Gemini on request, or by Groq when Gemini is at its limit and a Groq key is set. Every
            one is a call against your API quota, and the facts change whenever you switch age group
            or pick a different team — so by default nothing is written until you press the button
            on the card.
          </p>
          <label className="mt-3 flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
            <input
              type="checkbox"
              checked={summaryMode === "auto"}
              onChange={(event) => onSummaryMode(event.target.checked ? "auto" : "ask")}
              className="h-4 w-4"
            />
            Write them automatically
          </label>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {summaryMode === "auto"
              ? "Every card fetches its own write-up as soon as it has something to say."
              : "Nothing is sent until you ask for it."}
          </p>
        </div>

        <NotificationSettings
          prefs={notifyPrefs}
          onPrefs={onNotifyPrefs}
          followedName={followedName}
          hasCutLine={settings.postseasonFormat === "cut"}
        />

        <div className="mt-8 rounded-lg border border-slate-200 bg-slate-50 p-5 dark:border-slate-700 dark:bg-slate-900">
          <h3 className="text-lg font-black tracking-tight text-slate-950 dark:text-slate-100">
            Data
          </h3>
          <p className="mt-2 text-xs font-bold text-slate-500 dark:text-slate-400">
            Backup JSON saves everything in this browser — every season, the Team Rankings pool, and
            your theme and mode. Export CSV covers this season&apos;s schedule plus Team Rankings.
            Import Backup JSON takes either that file or a Team Rankings backup on its own.
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400" data-testid="freshness">
            This season last changed {agoLabel(seasonUpdatedAt)}.{" "}
            <span className={backupOverdue ? "font-bold text-amber-700 dark:text-amber-300" : ""}>
              Last backup: {agoLabel(lastBackupAt)}.
              {backupOverdue &&
                " Everything here lives in this browser alone; a backup is the only copy elsewhere."}
            </span>
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <EditLock>
              <label className="cursor-pointer rounded-lg bg-slate-950 px-4 py-2 text-sm font-bold text-white shadow-xs hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200">
                Import CSV
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  aria-label="Import schedule CSV"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) importCSV(file);
                    event.currentTarget.value = "";
                  }}
                />
              </label>
              <label className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 shadow-xs hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700">
                Import Backup JSON
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  aria-label="Import backup JSON"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) importBackup(file);
                    event.currentTarget.value = "";
                  }}
                />
              </label>
            </EditLock>
            <button
              onClick={exportCSV}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 shadow-xs hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              Export CSV
            </button>
            <button
              onClick={() => {
                exportBackup();
                // The note is written by the export itself; this only redraws the line above.
                setLastBackupAt(lastBackupTakenAt("league"));
              }}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 shadow-xs hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              Backup JSON
            </button>
            <EditLock>
              <button
                onClick={loadDemoSeason}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 shadow-xs hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                Load Demo
              </button>
              <button onClick={resetSeason} className={buttonClasses.danger}>
                Reset Season
              </button>
            </EditLock>
          </div>
          <ReplacedBackupLine {...replacedBackup} />
        </div>

        {onOpenCloud && (
          <div className="mt-8 rounded-lg border border-slate-200 bg-slate-50 p-5 dark:border-slate-700 dark:bg-slate-900">
            <h3 className="text-lg font-black tracking-tight text-slate-950 dark:text-slate-100">
              Your data on every device
            </h3>
            <p className="mt-2 text-xs font-bold text-slate-500 dark:text-slate-400">
              Keep a copy of everything here in the cloud, and every phone, laptop or tablet you
              sign in on with Google opens on the same data.
            </p>
            <div className="mt-4">
              <button
                onClick={onOpenCloud}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 shadow-xs hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                Your cloud copy
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
