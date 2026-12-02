import {
  DEFAULT_SETTINGS,
  GAME_STAT_CAP,
  RUN_SCORE_CAP,
  DEFAULT_TIEBREAKER_ORDER,
  POSTSEASON_FORMAT_VALUES,
  SCORE_DETAIL_VALUES,
  type GameLog,
  type Matchup,
  type ModelAggression,
  type PitchMode,
  type PostseasonFormat,
  type RecapGrouping,
  type ScoreDetail,
  type Settings,
  type TeamBase,
  type TiebreakerFactor,
} from "./types";
import { normalizeDateInput } from "./date";

const AGGRESSION_VALUES: ModelAggression[] = ["Conservative", "Balanced", "Aggressive"];
const PITCH_MODE_VALUES: PitchMode[] = ["machine", "coach", "player"];
const RECAP_GROUPING_VALUES: RecapGrouping[] = ["game", "date", "week"];
const TIEBREAKER_VALUES: TiebreakerFactor[] = [
  "headToHead",
  "runDifferential",
  "runsAgainst",
  "runsFor",
];

export const isString = (v: unknown): v is string => typeof v === "string";
export const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const isBoolean = (v: unknown): v is boolean => typeof v === "boolean";
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const cleanId = (value: string) => value.trim();
/**
 * The longest a League team's name is kept. A stored one is cut to it as it is read, and the field
 * a name is corrected in takes no more: it took any length, and a name of 300 characters with no
 * space in it pushed every other column of Standings off the page until the next load cut it.
 */
export const TEAM_NAME_MAX = 120;
const cleanName = (value: string) => value.trim().slice(0, TEAM_NAME_MAX);
const clampStatText = (value: unknown, maxValue: number) => {
  if (value === undefined || value === null) return "";
  const raw = String(value).trim();
  if (!raw) return "";
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return "";
  return String(Math.min(maxValue, Math.max(0, Math.round(numeric))));
};
const clampRunText = (value: unknown) => clampStatText(value, RUN_SCORE_CAP);
const clampGameStatText = (value: unknown) => clampStatText(value, GAME_STAT_CAP);
const clampInningsText = (value: unknown) => {
  const text = String(value ?? "").trim();
  // Nothing there is the usual six, as every reader of a log takes it (`sim.ts`, `share.ts`, the
  // CSV). `Number("")` is 0, which is a number, and was held up to 1: a log with no innings came
  // back as a one-inning game, and its strikeouts a game were worked out six times too high.
  if (text === "") return "6";
  const numeric = Number(text);
  if (!Number.isFinite(numeric)) return "6";
  return String(Math.min(10, Math.max(1, Math.round(numeric))));
};

export const isTeamBase = (v: unknown): v is TeamBase =>
  isRecord(v) &&
  isString(v.id) &&
  isString(v.name) &&
  cleanId(v.id).length > 0 &&
  cleanName(v.name).length > 0;
export const isMatchup = (v: unknown): v is Matchup =>
  isRecord(v) &&
  isString(v.id) &&
  isString(v.date) &&
  isString(v.away) &&
  isString(v.home) &&
  cleanId(v.id).length > 0 &&
  cleanId(v.away).length > 0 &&
  cleanId(v.home).length > 0 &&
  cleanId(v.away) !== cleanId(v.home);
export const isGameLog = (v: unknown): v is GameLog =>
  isRecord(v) &&
  isString(v.awayRuns) &&
  isString(v.awayHits) &&
  isString(v.awayK) &&
  isString(v.homeRuns) &&
  isString(v.homeHits) &&
  isString(v.homeK) &&
  isString(v.innings) &&
  (v.isFinal === undefined || isBoolean(v.isFinal));

export const coerceTeams = (raw: unknown): TeamBase[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: TeamBase[] = [];
  raw.forEach((item) => {
    if (!isRecord(item) || !isString(item.id) || !isString(item.name)) return;
    const id = cleanId(item.id);
    const name = cleanName(item.name);
    if (!id || !name || seen.has(id)) return;
    seen.add(id);
    // A stored pick is kept as the opaque id it is. This side of the app cannot see the Team
    // Rankings pool, so "does this club still exist" is a question only a reader of the pool can
    // answer — `leagueScoutBridge` does, and reports it. Dropping the id here because the pool is
    // not loaded yet would erase a person's answer every time the app opened.
    const scoutTeamId = isString(item.scoutTeamId) ? cleanId(item.scoutTeamId) : "";
    // The GameChanger id beside it says which club it was, and means nothing without it.
    const scoutGcTeamId =
      scoutTeamId && isString(item.scoutGcTeamId) ? cleanId(item.scoutGcTeamId) : "";
    out.push({
      id,
      name,
      ...(scoutTeamId ? { scoutTeamId } : {}),
      ...(scoutGcTeamId ? { scoutGcTeamId } : {}),
    });
  });
  return out;
};

export const coerceMatchups = (raw: unknown, teams: TeamBase[] = []): Matchup[] => {
  if (!Array.isArray(raw)) return [];
  const teamIds = new Set(teams.map((team) => team.id));
  const requireKnownTeams = teamIds.size > 0;
  const seen = new Set<string>();
  const out: Matchup[] = [];
  raw.forEach((item) => {
    if (!isRecord(item)) return;
    const id = isString(item.id) ? cleanId(item.id) : "";
    const away = isString(item.away) ? cleanId(item.away) : "";
    const home = isString(item.home) ? cleanId(item.home) : "";
    if (!id || !away || !home || away === home || seen.has(id)) return;
    if (requireKnownTeams && (!teamIds.has(away) || !teamIds.has(home))) return;
    seen.add(id);
    out.push({
      id,
      away,
      home,
      date: normalizeDateInput(isString(item.date) ? item.date : ""),
      ...(isString(item.startTs) && Number.isFinite(Date.parse(item.startTs))
        ? { startTs: item.startTs }
        : {}),
    });
  });
  return out;
};

export const coerceLogs = (raw: unknown, matchups: Matchup[] = []): Record<string, GameLog> => {
  if (!isRecord(raw)) return {};
  const matchupIds = new Set(matchups.map((matchup) => matchup.id));
  const requireKnownGames = matchupIds.size > 0;
  const out: Record<string, GameLog> = {};
  Object.entries(raw).forEach(([key, value]) => {
    if (requireKnownGames && !matchupIds.has(key)) return;
    if (!isRecord(value)) return;
    const log: GameLog = {
      awayRuns: clampRunText(value.awayRuns),
      awayHits: clampGameStatText(value.awayHits),
      awayK: clampGameStatText(value.awayK),
      homeRuns: clampRunText(value.homeRuns),
      homeHits: clampGameStatText(value.homeHits),
      homeK: clampGameStatText(value.homeK),
      innings: clampInningsText(value.innings),
      isFinal: isBoolean(value.isFinal) ? value.isFinal : undefined,
    };
    if (value.awayErrors !== undefined) log.awayErrors = clampGameStatText(value.awayErrors);
    if (value.homeErrors !== undefined) log.homeErrors = clampGameStatText(value.homeErrors);
    if (value.awayWalksAllowed !== undefined)
      log.awayWalksAllowed = clampGameStatText(value.awayWalksAllowed);
    if (value.homeWalksAllowed !== undefined)
      log.homeWalksAllowed = clampGameStatText(value.homeWalksAllowed);
    // A final is a score and nothing more. Machine and coach pitch under the full box score once
    // needed strikeouts here too, but nothing on the way in asks for them — Verify Final takes a
    // score, Fill scores from Team Rankings writes runs — so the rule only ever surfaced as every
    // such final read back as not final on the next reload, and saved that way.
    const hasScore = log.awayRuns !== "" && log.homeRuns !== "";
    log.isFinal = Boolean(log.isFinal && hasScore);
    out[key] = log;
  });
  return out;
};

const coerceTiebreakerOrder = (raw: unknown, runDiffTiebreaker: boolean): TiebreakerFactor[] => {
  if (!Array.isArray(raw)) {
    return runDiffTiebreaker
      ? [...DEFAULT_TIEBREAKER_ORDER]
      : ["headToHead", "runsAgainst", "runsFor"];
  }
  // All four set to None is a choice, and the standings honour it; only a list with something in
  // it and nothing readable falls back below.
  if (raw.length === 0) return [];

  const order: TiebreakerFactor[] = [];
  raw.forEach((value) => {
    if (!isString(value)) return;
    const factor = value as TiebreakerFactor;
    if (!TIEBREAKER_VALUES.includes(factor) || order.includes(factor)) return;
    order.push(factor);
  });

  if (!order.length) return [...DEFAULT_TIEBREAKER_ORDER];

  const oldDefaultOrder: TiebreakerFactor[] = ["headToHead", "runDifferential", "runsAgainst"];
  const isLegacyDefaultOrder =
    order.length === oldDefaultOrder.length &&
    oldDefaultOrder.every((factor, index) => order[index] === factor);
  return isLegacyDefaultOrder ? [...DEFAULT_TIEBREAKER_ORDER] : order;
};

/**
 * The range each of Settings' numbers is kept within, and whether it is a whole number: what a
 * stored season is read with (`coerceSettings`) and what the Settings page holds a number to as it
 * is typed. They were one list here and none there, so the page took a Gold Cutoff of 0 or -3 or
 * 3.5 and showed standings worked out from it until the next load put it right, and took five
 * million games a team, which the forecast tried to play.
 */
export const SETTING_LIMITS = {
  goldCutoff: { min: 1, max: 64, whole: true },
  regularSeasonGamesPerTeam: { min: 0, max: 200, whole: true },
  winPoints: { min: 0, max: 10, whole: false },
  tiePoints: { min: 0, max: 10, whole: false },
} as const;

/** A number held to a setting's range; `fallback` where it is not a number at all. */
export const settingWithin = (
  value: number,
  limit: { min: number; max: number; whole: boolean },
  fallback: number
): number => {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(limit.max, Math.max(limit.min, limit.whole ? Math.round(value) : value));
};

export const coerceSettings = (raw: unknown): Settings => {
  if (!isRecord(raw)) return { ...DEFAULT_SETTINGS };
  const aggressionRaw = raw.modelAggression;
  const modelAggression: ModelAggression =
    isString(aggressionRaw) && AGGRESSION_VALUES.includes(aggressionRaw as ModelAggression)
      ? (aggressionRaw as ModelAggression)
      : DEFAULT_SETTINGS.modelAggression;
  const recapGroupingRaw = raw.recapGrouping;
  const recapGrouping: RecapGrouping =
    isString(recapGroupingRaw) && RECAP_GROUPING_VALUES.includes(recapGroupingRaw as RecapGrouping)
      ? (recapGroupingRaw as RecapGrouping)
      : DEFAULT_SETTINGS.recapGrouping;

  const postseasonRaw = raw.postseasonFormat;
  const postseasonFormat: PostseasonFormat =
    isString(postseasonRaw) && POSTSEASON_FORMAT_VALUES.includes(postseasonRaw as PostseasonFormat)
      ? (postseasonRaw as PostseasonFormat)
      : DEFAULT_SETTINGS.postseasonFormat;

  const pitchModeRaw = raw.pitchMode;
  const pitchMode: PitchMode =
    isString(pitchModeRaw) && PITCH_MODE_VALUES.includes(pitchModeRaw as PitchMode)
      ? (pitchModeRaw as PitchMode)
      : DEFAULT_SETTINGS.pitchMode;

  // A season saved before this setting existed has no stored value and lands on
  // the "runs" default, which is what those leagues were really recording anyway.
  const scoreDetailRaw = raw.scoreDetail;
  const scoreDetail: ScoreDetail =
    isString(scoreDetailRaw) && SCORE_DETAIL_VALUES.includes(scoreDetailRaw as ScoreDetail)
      ? (scoreDetailRaw as ScoreDetail)
      : DEFAULT_SETTINGS.scoreDetail;

  const runDiffTiebreaker = isBoolean(raw.runDiffTiebreaker)
    ? raw.runDiffTiebreaker
    : DEFAULT_SETTINGS.runDiffTiebreaker;

  return {
    postseasonFormat,
    goldCutoff: isNumber(raw.goldCutoff)
      ? settingWithin(raw.goldCutoff, SETTING_LIMITS.goldCutoff, DEFAULT_SETTINGS.goldCutoff)
      : DEFAULT_SETTINGS.goldCutoff,
    seasonLabel: isString(raw.seasonLabel)
      ? raw.seasonLabel.slice(0, 80)
      : DEFAULT_SETTINGS.seasonLabel,
    regularSeasonGamesPerTeam: isNumber(raw.regularSeasonGamesPerTeam)
      ? settingWithin(
          raw.regularSeasonGamesPerTeam,
          SETTING_LIMITS.regularSeasonGamesPerTeam,
          DEFAULT_SETTINGS.regularSeasonGamesPerTeam
        )
      : DEFAULT_SETTINGS.regularSeasonGamesPerTeam,
    defaultGameInnings: isNumber(raw.defaultGameInnings)
      ? Math.min(10, Math.max(1, Math.round(raw.defaultGameInnings)))
      : DEFAULT_SETTINGS.defaultGameInnings,
    winPoints: isNumber(raw.winPoints)
      ? settingWithin(raw.winPoints, SETTING_LIMITS.winPoints, DEFAULT_SETTINGS.winPoints)
      : DEFAULT_SETTINGS.winPoints,
    tiePoints: isNumber(raw.tiePoints)
      ? settingWithin(raw.tiePoints, SETTING_LIMITS.tiePoints, DEFAULT_SETTINGS.tiePoints)
      : DEFAULT_SETTINGS.tiePoints,
    runDiffTiebreaker,
    tiebreakerOrder: coerceTiebreakerOrder(raw.tiebreakerOrder, runDiffTiebreaker),
    maxScoreCap: RUN_SCORE_CAP,
    maxRunDifferential: isNumber(raw.maxRunDifferential)
      ? Math.min(RUN_SCORE_CAP, Math.max(0, Math.round(raw.maxRunDifferential)))
      : DEFAULT_SETTINGS.maxRunDifferential,
    autoRunDiffCap:
      typeof raw.autoRunDiffCap === "boolean"
        ? raw.autoRunDiffCap
        : DEFAULT_SETTINGS.autoRunDiffCap,
    useScoutResults:
      typeof raw.useScoutResults === "boolean"
        ? raw.useScoutResults
        : DEFAULT_SETTINGS.useScoutResults,
    modelAggression,
    pitchMode,
    scoreDetail,
    trackErrors: isBoolean(raw.trackErrors) ? raw.trackErrors : DEFAULT_SETTINGS.trackErrors,
    recapGrouping,
    ...(isBoolean(raw.teamsLocked) ? { teamsLocked: raw.teamsLocked } : {}),
    ...(isBoolean(raw.archived) ? { archived: raw.archived } : {}),
  };
};
