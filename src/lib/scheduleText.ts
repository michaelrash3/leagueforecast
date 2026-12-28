import { todayIsoDay } from "./date";
/**
 * Reads games out of pasted text — a CSV exported from a spreadsheet, or schedule lines copied off
 * a league site.
 *
 * Everything happens on the device: no key, no network call, nothing to run out. Deliberately
 * forgiving about layout and strict about content — a line it can't read is reported as skipped
 * rather than guessed at, since a wrong score is worse than a missing one, and a wrong score feeds
 * straight into the ratings where nobody would notice it.
 */

import { normalizeState } from "./teamRankings";

/** Runs in a youth game; anything past this is a misread, not a blowout. */
const MAX_SCORE = 99;
const MAX_NAME_LENGTH = 80;

const clampText = (value: unknown, max: number): string =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

export const clampScheduleName = (value: unknown): string => clampText(value, MAX_NAME_LENGTH);

/** A score is only kept when it is a whole, non-negative, plausible number of runs. */
const clampScheduleScore = (value: unknown): number | undefined => {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return undefined;
  const rounded = Math.round(numeric);
  if (rounded < 0 || rounded > MAX_SCORE) return undefined;
  return rounded;
};

/** An ISO `YYYY-MM-DD` day, or nothing. */
const clampScheduleDate = (value: unknown): string | undefined => {
  const date = clampText(value, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
};

/**
 * One game, from nobody's point of view in particular.
 *
 * A schedule names one team and its opponents; a game list names both sides. `teamA` absent means
 * the source only gave an opponent, so the importer supplies "whose schedule this is" — that is the
 * only difference between the two, and the review table renders them the same way.
 */
export type ParsedGameRow = {
  date?: string;
  /** Two-letter states, when the file named them. They describe the teams, not the game. */
  stateA?: string;
  stateB?: string;
  /** Home side when the source distinguished one. Absent = the subject team. */
  teamA?: string;
  teamB: string;
  scoreA?: number;
  scoreB?: number;
};

export type ParsedScheduleText = {
  subjectTeam?: string;
  games: ParsedGameRow[];
  /** Lines that held something but could not be read, verbatim, so the UI can show what it lost. */
  skipped: string[];
};

/**
 * A pasted game list is a whole league's season, not one team's schedule, so this cap is far above
 * the screenshot one — a screenshot holds a month, a CSV holds a year.
 */
export const SCHEDULE_TEXT_MAX_GAMES = 1000;

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const WEEKDAY = /^(?:mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun)[a-z]*\.?$/i;

/** `August 2026`, `Aug 2026` — a section header that dates the bare day numbers under it. */
export const MONTH_YEAR = /^([a-z]{3,9})\.?\s+(\d{4})$/i;

export const monthOf = (word: string): number | undefined =>
  MONTHS[word.slice(0, 4).toLowerCase()] ?? MONTHS[word.slice(0, 3).toLowerCase()];

/** A month written out or cut short, and nothing else: "Marlins" is no March. */
export const MONTH_WORD =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
/** A weekday and nothing else, where `WEEKDAY` above also takes "Monarchs" and "Thunder" for one. */
export const WEEKDAY_WORD =
  "(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|weds|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\\.?";

/**
 * A word in either case, letter by letter, for the patterns read with their case kept so that a
 * time zone is read in capitals alone (`TIME_ZONE`): "am" is `[aA][mM]`.
 */
const anyCase = (word: string): string =>
  word.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);
const MERIDIEM_WORD = `(?:${["am", "pm", "a\\.m\\.", "p\\.m\\."].map(anyCase).join("|")})`;
const CLOCK = `\\d{1,2}(?::\\d{2})?\\s*${MERIDIEM_WORD}|\\d{1,2}:\\d{2}`;
/** A range of bare hours only with its AM or PM: "9-11" alone is as likely a score or a day. */
const CLOCK_RANGE = `\\d{1,2}(?::\\d{2})?\\s*(?:${MERIDIEM_WORD}\\s*)?[-–—]\\s*\\d{1,2}(?::\\d{2})?\\s*${MERIDIEM_WORD}|\\d{1,2}:\\d{2}\\s*[-–—]\\s*\\d{1,2}:\\d{2}`;
/**
 * A US time zone after a start, "EDT", "PT", "(CST)": in capitals, as sites print one. Read in any
 * case, a town's short form after a start was taken for one, and "6:30 PM Mt Comets" came in as a
 * team "Comets" beside the saved "Mt Comets".
 */
const TIME_ZONE = "(?:\\s*\\(?[ECMP][SD]?T\\)?)?";
/** A start by the clock. "Noon" or "12 Noon": a number before it otherwise is a day, "Sat 26 Noon". */
const CLOCK_START = `(?:(?:${CLOCK_RANGE}|${CLOCK})${TIME_ZONE}|(?:12(?::00)?\\s*)?${anyCase("noon")})`;
/** A start by the clock, or one not set yet: "TBA", "TBD". */
const START = `(?:${CLOCK_START}|${anyCase("tba")}|${anyCase("tbd")})`;
/**
 * A start time, which says nothing about who played: `9:00 AM`, `9am`, `18:30`; a range, `9:00-11:00
 * AM` or `9-11 AM`; with its time zone, `6:30 PM EDT`; `Noon`; or `TBA`, a start not set yet: beside
 * spaces or the commas of a line read whole. Read as names, the zone, the range and the word were
 * part of the team after them, "EDT Falcons" for every away team of a site that prints the zone.
 * No `i` flag, for the zone's sake: every other word in it is written in either case (`anyCase`).
 */
export const TIME = new RegExp(`(?:^|[\\s,])${START}(?=[\\s,]|$)`, "g");
export const ONLY_TIME = new RegExp(`^${START}$`);
/** A cell or an end of a line that is a start by the clock, never "TBD", which an opponent can be. */
const ONLY_CLOCK = new RegExp(`^${CLOCK_START}$`);
const LEADING_CLOCK = new RegExp(`^${CLOCK_START}(?=\\s|$)\\s*`);
const TRAILING_CLOCK = new RegExp(`\\s+${CLOCK_START}$`);
/** A start not set yet, before the marker of the game it is the start of: "TBD vs. Storm". */
const LEADING_UNSET_START = /^(?:tbd|tba)\s+(?=(?:vs\.?|v\.?|@|at)\s)/i;
/**
 * Where it is played, in a cell of its own or at the end of a line: "Field 3", "Fld 2B", "Diamond
 * B". Narrower than the league reader's, which takes any three letters after the word: here the
 * opponent is the one name on the line, and "vs. Diamond Sox" has to stay a team.
 */
const FIELD_NAME =
  "(?:(?:field|fld)\\s*#?\\s*(?:\\d{1,2}[a-z]?|[a-z])|diamond\\s*#?\\s*(?:\\d{1,2}|[a-z]))";
const ONLY_FIELD = new RegExp(`^${FIELD_NAME}$`, "i");
const TRAILING_FIELD = new RegExp(`(?:\\s*[-–,|]\\s*|\\s+)(?:(?:@|at)\\s+)?${FIELD_NAME}$`, "i");
/**
 * Which game of the day it is, at the end of a line or in a cell of its own: "(DH)", "Game 2",
 * "(G2)", "DH". A doubleheader's label, never part of who played: read as a name, the second game
 * of every doubleheader was against a team called "Rockets Game 2" or "Storm (DH)". "DH" bare is
 * read in capitals alone, the way "(DH)" is written, and "G2" only in brackets.
 */
const GAME_LABEL = "(?:dh|double\\s?header|(?:game|gm|g)\\s*#?\\s*\\d{1,2})";
const GAME_LABEL_SUFFIX = new RegExp(
  `\\s+(?:\\(\\s*${GAME_LABEL}\\s*\\)|(?:game|gm)\\s*#?\\s*\\d{1,2})\\s*$`,
  "i"
);
const BARE_DH_SUFFIX = /\s+DH\s*$/;
export const ONLY_GAME_LABEL = new RegExp(
  `^(?:\\(\\s*${GAME_LABEL}\\s*\\)|dh|double\\s?header|(?:game|gm)\\s*#?\\s*\\d{1,2})$`,
  "i"
);
/** `text` without the game's label at its end. */
export const withoutGameLabel = (text: string): string =>
  text.replace(GAME_LABEL_SUFFIX, "").replace(BARE_DH_SUFFIX, "");
/**
 * The same label before the sides, after the day and the start: "Game 1 Comets @ Rockets". Not
 * before a bracket's slot, "Game 3 Winner @ Comets", which is nobody yet and is told by its
 * "Game 3".
 */
export const LEADING_GAME_LABEL =
  /^(?:game|gm)\s*#?\s*\d{1,2}\s*[:.)–-]?\s+(?!(?:winner|loser)\b)/i;

const iso = (year: number, month: number, day: number): string | undefined => {
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  // Bounds alone would accept February 31st, which then looks like a real date everywhere
  // downstream. Round-tripping through the calendar rejects it, leap years included.
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

type DateContext = {
  year?: number;
  month?: number;
  /**
   * The month of the last date read on the year in `year`, set only by `parseScheduleText` as it
   * reads a paste top to bottom: a date with no year of its own whose month falls well before it
   * is the next year's, as January after December is.
   */
  lastMonth?: number;
  /** Today, as "2026-10-26", for telling a game still to come (`parseScheduleText`). */
  today?: string;
};

/** A month this far before the last one read is taken as the next year's. */
const YEAR_TURNS_BY = 6;

/** The year a date with no year of its own is on: the context's, or the next where it turned. */
const contextYear = (month: number, context: DateContext): number | undefined =>
  context.year !== undefined &&
  context.lastMonth !== undefined &&
  month < context.lastMonth - YEAR_TURNS_BY
    ? context.year + 1
    : context.year;

/**
 * Reads a date in whatever shape it arrived. A year is never invented: `8/22` with no year context
 * yields no date at all, which the rest of the app already handles, rather than a wrong one.
 */
export const parseScheduleDate = (raw: string, context: DateContext = {}): string | undefined => {
  const value = raw
    .trim()
    .replace(/,/g, " ")
    .replace(/\s{2,}/g, " ");
  if (!value) return undefined;

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (isoMatch) return iso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));

  // 8/22/2026, 8-22-26, 8/22
  const numeric = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/.exec(value);
  if (numeric) {
    const month = Number(numeric[1]);
    const day = Number(numeric[2]);
    const rawYear = numeric[3];
    const year = rawYear
      ? rawYear.length === 2
        ? 2000 + Number(rawYear)
        : Number(rawYear)
      : contextYear(month, context);
    return year === undefined ? undefined : iso(year, month, day);
  }

  // Aug 22 2026, August 22, 22 Aug 2026
  const words = value.split(" ").filter(Boolean);
  let month: number | undefined;
  let day: number | undefined;
  let year: number | undefined;
  words.forEach((word) => {
    if (WEEKDAY.test(word) && monthOf(word) === undefined) return;
    const named = /^[a-z]{3,9}\.?$/i.test(word) ? monthOf(word.replace(".", "")) : undefined;
    if (named !== undefined && month === undefined) {
      month = named;
      return;
    }
    if (/^\d{4}$/.test(word)) {
      year = Number(word);
      return;
    }
    if (/^\d{1,2}(?:st|nd|rd|th)?$/i.test(word) && day === undefined) {
      day = Number(word.replace(/\D/g, ""));
    }
  });

  month = month ?? context.month;
  if (month !== undefined) year = year ?? contextYear(month, context);
  if (day === undefined || month === undefined || year === undefined) return undefined;
  return iso(year, month, day);
};

/**
 * `W 6-5`, `L 3-10`, `6–5`, `6 - 5`. With no result letter the first number is the subject team's.
 * With one, the letter decides who won, whichever number a site writes first: GameChanger and most
 * league sites write the winner's score first, so `L 5-3` is a 3-5 loss, where reading the numbers
 * alone filed it as a 5-3 win. A tie letter on two different numbers says two things, and is no
 * score.
 */
export const parseScorePair = (
  raw: string
): { teamScore: number; opponentScore: number } | undefined => {
  // A start time, "6:00" or "12:30", is not a 6-0: two digits after a colon are minutes.
  if (/^\d{1,2}:\d{2}$/.test(raw.trim())) return undefined;
  const match = /^(?:([wlt])\s*)?(\d{1,3})\s*[-–—:]\s*(\d{1,3})$/i.exec(raw.trim());
  if (!match) return undefined;
  const first = Number(match[2]);
  const second = Number(match[3]);
  const result = match[1]?.toLowerCase();
  if (result === "t")
    return first === second ? { teamScore: first, opponentScore: second } : undefined;
  if (result === "w" || result === "l") {
    const [high, low] = first >= second ? [first, second] : [second, first];
    return result === "w"
      ? { teamScore: high, opponentScore: low }
      : { teamScore: low, opponentScore: high };
  }
  return { teamScore: first, opponentScore: second };
};

/**
 * A result as a cell or a line's end writes it, with what sites put around the numbers taken off:
 * a status after them, "L 3-10 F/6", "W 7-6 (F/8)"; "Final" before them, "Final 6-5"; "Tie" after a
 * level one, "6-6 Tie". `parseScorePair` reads the bare pair alone, so a result cell holding any of
 * these came back a dated game with no score, and nothing in the skipped list to say so. A "Tie" on
 * two different numbers says two things, as a tie letter does, and is no score.
 */
const readResult = (raw: string): { teamScore: number; opponentScore: number } | undefined => {
  let value = raw.trim();
  for (let i = 0; i < 3 && STATUS_SUFFIX.test(value); i += 1) {
    value = value.replace(STATUS_SUFFIX, "").trim();
  }
  value = value.replace(/^final\s*[:–-]?\s*(?=[wlt\d])/i, "");
  const tie = /\s+tie$/i.test(value);
  const pair = parseScorePair(tie ? value.replace(/\s+tie$/i, "") : value);
  return pair && tie && pair.teamScore !== pair.opponentScore ? undefined : pair;
};

const HOME_WORDS = new Set(["vs", "vs.", "v", "v.", "home", "h", "true", "yes"]);
const AWAY_WORDS = new Set(["@", "at", "away", "a", "false", "no"]);

const parseHomeAway = (raw: string): boolean | undefined => {
  const value = raw.trim().toLowerCase();
  if (HOME_WORDS.has(value)) return true;
  if (AWAY_WORDS.has(value)) return false;
  return undefined;
};

/** Splits `vs. Velocirabbits` into the marker and the name; the marker is optional. */
const splitOpponent = (raw: string): { opponent: string; isHome?: boolean } => {
  const value = raw.trim();
  const marker = /^(vs\.?|v\.?|@|at)\s+(.*)$/i.exec(value);
  if (!marker) return { opponent: value };
  return {
    opponent: (marker[2] ?? "").trim(),
    isHome: !/^(@|at)$/i.test(marker[1] ?? ""),
  };
};

/** A minimal CSV cell reader: enough for quoted names with commas, which is why quotes exist. */
export const splitCells = (line: string, delimiter: string): string[] => {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else quoted = false;
      } else current += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) {
      cells.push(current.trim());
      current = "";
    } else current += char;
  }
  cells.push(current.trim());
  return cells;
};

const headerKey = (cell: string) => cell.toLowerCase().replace(/[^a-z]/g, "");

/**
 * Two layouts show up in the wild, and they need different columns:
 *
 * - **Matchup** — a whole league's results, both sides named per row:
 *   `Date, Home Team, Home Team Score, Away Team, Away Team Score`. Nothing is relative to anyone.
 * - **Schedule** — one team's season, only the other side named per row:
 *   `Date, Opponent, Us, Them`. Every score is from that team's point of view, so the importer has
 *   to be told who that team is.
 */
const MATCHUP_HEADERS = {
  date: ["date", "gamedate", "day", "when", "played"],
  teamA: ["hometeam", "home", "hometeamname", "host"],
  scoreA: ["hometeamscore", "homescore", "homeruns", "homepoints", "hometeamruns"],
  teamB: ["awayteam", "away", "visitor", "visitors", "visitingteam", "awayteamname"],
  scoreB: ["awayteamscore", "awayscore", "awayruns", "awaypoints", "visitorscore", "awayteamruns"],
  stateA: ["homestate", "hometeamstate"],
  stateB: ["awaystate", "awayteamstate", "visitorstate"],
} as const;

const SCHEDULE_HEADERS = {
  date: ["date", "gamedate", "day", "when", "played"],
  opponent: ["opponent", "opp", "versus", "vsteam", "opponentteam", "opponentname"],
  homeAway: ["homeaway", "ha", "location", "site", "venue", "home", "hostoraway"],
  teamScore: ["ourscore", "teamscore", "myscore", "us", "runsfor", "rf", "we", "scorefor", "score"],
  opponentScore: [
    "oppscore",
    "opponentscore",
    "theirscore",
    "them",
    "runsagainst",
    "ra",
    "against",
    "scoreagainst",
  ],
  result: ["result", "finalscore", "final", "wl"],
  subject: ["team", "myteam", "ourteam", "subject"],
  stateB: ["state", "opponentstate", "oppstate"],
} as const;

type MatchupMap = Partial<Record<keyof typeof MATCHUP_HEADERS, number>>;
type ScheduleMap = Partial<Record<keyof typeof SCHEDULE_HEADERS, number>>;
type ColumnMap = ({ kind: "matchup" } & MatchupMap) | ({ kind: "schedule" } & ScheduleMap);

const matchColumns = <T extends Record<string, readonly string[]>>(
  cells: string[],
  fields: T
): { map: Partial<Record<keyof T, number>>; matched: number } => {
  const map: Partial<Record<keyof T, number>> = {};
  let matched = 0;
  cells.forEach((cell, index) => {
    const key = headerKey(cell);
    if (!key) return;
    (Object.keys(fields) as (keyof T)[]).forEach((field) => {
      if (map[field] !== undefined) return;
      if (fields[field as string]?.includes(key)) {
        map[field] = index;
        matched += 1;
      }
    });
  });
  return { map, matched };
};

export const readHeader = (cells: string[]): ColumnMap | null => {
  // A Date, When or Played column is the date, whatever came before it: under "Day, Date,
  // Opponent" the weekday's column was taken for it, the first of the date's names to be met, and
  // no row had a date. A Day column is still the date where it is the only one of them.
  const date = cells.findIndex((cell) => /^(?:(?:game)?date|when|played)$/.test(headerKey(cell)));
  const dated = date < 0 ? {} : { date };
  // Matchup wins when both sides are named: "Home Team"/"Away Team" is unambiguous, while a lone
  // "Home" column in a schedule means home-or-away.
  const matchup = matchColumns(cells, MATCHUP_HEADERS);
  if (matchup.map.teamA !== undefined && matchup.map.teamB !== undefined) {
    return { kind: "matchup", ...matchup.map, ...dated };
  }
  const schedule = matchColumns(cells, SCHEDULE_HEADERS);
  // One stray match (a team literally named "Result") shouldn't turn a data row into a header.
  return schedule.matched >= 2 ? { kind: "schedule", ...schedule.map, ...dated } : null;
};

/**
 * A cell that says when or where a game is, or which of the day's it is, and never who played: a
 * start by the clock, a weekday, a field, a doubleheader's label.
 */
const ONLY_WEEKDAY = new RegExp(`^${WEEKDAY_WORD},?$`, "i");
const WEEKDAY_FIRST = new RegExp(`^${WEEKDAY_WORD},?\\s+`, "i");
const isAsideCell = (value: string): boolean =>
  ONLY_CLOCK.test(value) ||
  ONLY_WEEKDAY.test(value) ||
  ONLY_FIELD.test(value) ||
  ONLY_GAME_LABEL.test(value);

/**
 * No header row: assume the order a person would naturally write, over the cells that could name
 * a team or a score. A start time, a weekday or a field between them is passed over: counted as a
 * column, "8/22/2026,6:00 PM,Velocirabbits,W 6-5" was a game against a team called "6:00 PM", and
 * a table copied off a site with its Day column, one against "Sat". Null for a row with fewer than
 * two cells left, which lays out nothing to read the rows under it by.
 *
 * The first cell is a date with its weekday on it too, "Sat 8/22", which `parseScheduleDate` does
 * not read (and is pinned not to, in `scheduleText.test.ts`). Asked of the cell as written, a day
 * like that was no date, and once the start beside it was passed over the three cells left were
 * read as an opponent and two scores: "Sat 8/22,Storm,6:00 PM,Riverside Park" was a game against
 * "Sat 8/22", a new team for every row. An empty first cell is the day's too, and so is a number
 * alone, the day of the month a heading names, "SAT 30": neither is an opponent.
 */
const positionalMap = (cells: string[]): ColumnMap | null => {
  const kept = cells
    .map((_, index) => index)
    .filter((index) => !isAsideCell((cells[index] ?? "").trim()));
  const [first, second, third, fourth] = kept;
  if (first === undefined || second === undefined) return null;
  const day = (cells[first] ?? "").trim().replace(WEEKDAY_FIRST, "");
  const datedFirst =
    !day || /^\d{1,2}$/.test(day) || parseScheduleDate(day, { year: 2000 }) !== undefined;
  // Where the row starts at its opponent, a weekday alone in front of it stands where the other
  // rows have their day: passed over with nothing in its place, "Thu,@ Sun Devils,," laid the table
  // out with no date column, and no row under it had a date.
  const weekday = ONLY_WEEKDAY.test((cells[0] ?? "").trim()) ? { date: 0 } : {};
  // And a first cell with its marker on it, "vs. Storm", is the opponent however many cells follow,
  // with its result or the two sides' runs after it: under a row with a weekday and no day,
  // "Thu,vs. Storm,6 PM,3,,Away", it was taken for the day, and every row of the table was a game
  // against its own score.
  if (!datedFirst && splitOpponent(cells[first] ?? "").isHome !== undefined) {
    return third === undefined || readResult(cells[second] ?? "")
      ? { kind: "schedule", opponent: first, result: second, ...weekday }
      : { kind: "schedule", opponent: first, teamScore: second, opponentScore: third, ...weekday };
  }
  if (third !== undefined && fourth !== undefined) {
    // A whole result in the third, "W 6-5", is the result, with a place or a note after it; as one
    // side's runs it was no number, and the game came in dated with no score.
    return readResult(cells[third] ?? "")
      ? { kind: "schedule", date: first, opponent: second, result: third }
      : {
          kind: "schedule",
          date: first,
          opponent: second,
          teamScore: third,
          opponentScore: fourth,
        };
  }
  if (third !== undefined) {
    // A date first is a date, opponent and result, whatever the third holds: a start time there,
    // "6:00", is no score, and read as two score columns it made the date the opponent.
    return datedFirst || readResult(cells[third] ?? "")
      ? { kind: "schedule", date: first, opponent: second, result: third }
      : { kind: "schedule", opponent: first, teamScore: second, opponentScore: third, ...weekday };
  }
  // An opponent and its result, "Velocirabbits,W 6-5": read as a date and an opponent, the result
  // was the opponent, and the line re-read whole gave a team called "Velocirabbits,W".
  return !datedFirst && readResult(cells[second] ?? "")
    ? { kind: "schedule", opponent: first, result: second, ...weekday }
    : { kind: "schedule", date: first, opponent: second };
};

export const cellAt = (cells: string[], index: number | undefined): string =>
  index === undefined ? "" : (cells[index] ?? "");

/** Both sides named outright: nothing is relative, so there is nothing to resolve. */
const matchupFromCells = (
  cells: string[],
  map: { kind: "matchup" } & MatchupMap,
  context: DateContext
): ParsedGameRow | null => {
  const teamA = cellAt(cells, map.teamA).trim();
  const teamB = cellAt(cells, map.teamB).trim();
  if (!teamA || !teamB) return null;

  const date = parseScheduleDate(cellAt(cells, map.date), context);
  const rawA = cellAt(cells, map.scoreA).trim();
  const rawB = cellAt(cells, map.scoreB).trim();
  const played = rawA !== "" && rawB !== "";

  const stateA = normalizeState(cellAt(cells, map.stateA));
  const stateB = normalizeState(cellAt(cells, map.stateB));

  return {
    teamA,
    teamB,
    ...(date ? { date } : {}),
    ...(stateA ? { stateA } : {}),
    ...(stateB ? { stateB } : {}),
    ...(played ? { scoreA: Number(rawA), scoreB: Number(rawB) } : {}),
  };
};

const rowFromCells = (
  cells: string[],
  map: { kind: "schedule" } & ScheduleMap,
  context: DateContext
): ParsedGameRow | null => {
  const opponentRaw = cellAt(cells, map.opponent);
  if (!opponentRaw.trim()) return null;

  const { opponent, isHome: markerHome } = splitOpponent(opponentRaw);
  if (!opponent) return null;

  // A day written with its weekday, "Sat 8/22/2026", is read without it where it is not read with
  // it. A row with one was dated only when its opponent's name sent it to be read as a line, "Cal
  // Ripken 13-15", and such a name is now read from its cell.
  const day = cellAt(cells, map.date);
  const date =
    parseScheduleDate(day, context) ??
    parseScheduleDate(day.trim().replace(WEEKDAY_FIRST, ""), context);
  const homeAway = parseHomeAway(cellAt(cells, map.homeAway));

  // Scores can arrive as two columns or as one "6-5" cell; a lone score column holding "6-5" is
  // the combined form, which is how most sites print it.
  let teamScore: number | undefined;
  let opponentScore: number | undefined;
  const combined = readResult(cellAt(cells, map.result));
  const fromScoreCell =
    map.opponentScore === undefined ? readResult(cellAt(cells, map.teamScore)) : undefined;
  if (combined) {
    ({ teamScore, opponentScore } = combined);
  } else if (fromScoreCell) {
    ({ teamScore, opponentScore } = fromScoreCell);
  } else {
    const a = cellAt(cells, map.teamScore).trim();
    const b = cellAt(cells, map.opponentScore).trim();
    if (a !== "" && b !== "") {
      teamScore = Number(a);
      opponentScore = Number(b);
    }
  }

  // `homeAway`/`markerHome` are read so the marker can be stripped off the name, but they are not
  // carried further: ratings here are neutral-site, so which side hosted changes nothing.
  void homeAway;
  void markerHome;

  const stateB = normalizeState(cellAt(cells, map.stateB));

  return {
    teamB: opponent,
    ...(date ? { date } : {}),
    ...(stateB ? { stateB } : {}),
    ...(teamScore !== undefined && opponentScore !== undefined
      ? { scoreA: teamScore, scoreB: opponentScore }
      : {}),
  };
};

/**
 * Trailing status words these sites print after a result: `W 6-5 Final`, `L 3-10 F/6`, and the same
 * in brackets or with the innings on it, `W 7-6 (F/8)`, `6-5 Final/6`, `6-5 (8 inn)`. The bracketed
 * ones were not read, and with one still on the line the score before it was not at the line's end:
 * "SAT 22 vs. Velocirabbits W 6-5 (F/8)" came in as a game with no score against a team called
 * "Velocirabbits W 6-5 (F/8)".
 */
const STATUS_WORD =
  "(?:final(?:\\s*\\/\\s*\\d{1,2})?|f\\/\\d+|complete|completed|forfeit(?:ed)?|postponed|\\d{1,2}\\s*inn(?:ings?)?\\.?)";
export const STATUS_SUFFIX = new RegExp(
  `\\s+(?:\\(\\s*${STATUS_WORD}\\s*\\)|${STATUS_WORD})\\s*$`,
  "i"
);

/**
 * True when a row read as a table clearly swallowed prose it should not have: its opponent still
 * holds a `vs.`/`@` marker or a whole score. That is what a comma inside a schedule line does —
 * `August 22, 2026 vs. X W 6-5` splits into two "cells" that are not cells at all.
 *
 * Not a cell that is the opponent after all, its name one that only looks like a score, "Babe Ruth
 * 13-15 Blue" or "Storm (10-2)" (`holdsScore`): read whole, such a row of a table either could not
 * be read or ran its cells together into a name, "8/22/2026,Babe Ruth 13-15 Blue,". Unless the cell
 * starts with the year of a day split at its comma, "2027 Smithtown 10-12 Red", which is a line.
 */
const looksUnparsed = (row: ParsedGameRow): boolean =>
  /(?:^|\s)(?:vs\.?|@|at)\s/i.test(row.teamB) ||
  holdsScore(row.teamB) ||
  /^\d{4}\s.*\d\s*[-–—]\s*\d/.test(row.teamB);

/**
 * Two ages a year apart, "11-12" or "9-10U": the age range a team's name carries ("Majors 11-12",
 * "Bombers 9-10U"), which read as a score skipped the row or took the numbers for a result.
 */
const AGE_SPAN = /^(\d{1,2})\s*[-–—]\s*(\d{1,2})\s*u?$/i;
// Not the front of a day written with dashes, "9-12-26", which is no division.
const AGE_SPAN_IN = /\b(\d{1,2})\s*[-–—]\s*(\d{1,2})u?\b(?![-/]\d)/gi;
/** A side's record in brackets, "(10-2)" or "(10-2-1)", as a site prints it after a name. */
const RECORD_IN = /\(\d{1,2}-\d{1,2}(?:-\d{1,2})?\)/g;
/**
 * Two ages that name a division: a year apart, as `isAgeSpan` reads them, or up to three apart with
 * the younger first, or any two from 13 to 19: 8-10, 9-12, 10-12, 13-15, 16-18 and 13-18 are the
 * divisions leagues play in. No wider, since each is also a score a site can write.
 */
const isAgeDivision = (low: number, high: number): boolean =>
  low >= 5 && (high === low + 1 || (high > low && high <= 19 && (high <= low + 3 || low >= 13)));
/**
 * `text` without what a name carries that is written like a score, for telling a score left inside
 * a name from the name: a record in brackets, and an age division. Only ages a year apart were let
 * through (`isAgeSpan`), so 8-10, 10-12, 13-15 and 16-18 were each a score: "vs. Babe Ruth 13-15
 * Blue W 6-5" and "Smithtown 10-12 All Stars @ Rockets" were handed back as skipped, where both had
 * been read. `isAgeSpan` stays as narrow as it was: it decides whether two numbers at a line's end
 * are the result, and widened it would take an unlettered 7-10 for part of the name.
 */
export const withoutAgeSpans = (text: string): string =>
  text
    .replace(RECORD_IN, " ")
    .replace(AGE_SPAN_IN, (span, low: string, high: string) =>
      isAgeDivision(Number(low), Number(high)) ? " " : span
    );
/**
 * True for a name with a whole score still in it, "Storm 6-5 in 8". Two numbers of up to three
 * digits with no digit either side: found anywhere in a run of digits, a season on a name, "Storm
 * 2025-26", was the score 025-26.
 */
const holdsScore = (name: string): boolean =>
  /(?<!\d)\d{1,3}\s*[-–—]\s*\d{1,3}(?!\d)/.test(withoutAgeSpans(name));
export const isAgeSpan = (text: string): boolean => {
  const read = AGE_SPAN.exec(text.trim());
  if (!read) return false;
  const low = Number(read[1]);
  return low >= 5 && Number(read[2]) === low + 1 && low <= 18;
};

/**
 * What stands between the two sides of a line that names both, "Comets vs Rockets", "Comets @
 * Rockets": the marker a one-team schedule writes before its opponent, in the middle instead. Not
 * "at", which as often comes before where the game is: read as a marker, "8/22/2026 Storm at
 * Riverside Park" on a team's own schedule was a game between Storm and a team called Riverside
 * Park, neither of them the team whose schedule it is.
 */
const INNER_MARKER = /\s*@\s*|\s+(?:vs\.?|v\.?|versus)\s+/gi;
/** True where a marker starts `text`, or stands between two sides in it. */
const marked = (text: string): boolean =>
  splitOpponent(text).isHome !== undefined || text.search(INNER_MARKER) >= 0;
/**
 * What a line of a standings table or a page's furniture reads as when it ends like a score:
 * "Record: 5-3", "Overall 12-4", "Home 3-1". None is an opponent.
 */
const NOT_A_NAME =
  /^(?:record|overall|standings|totals?|runs|scores?|results?|schedule|conference|league|division|home|away|wins|losses|streak|pct|w-l)$/i;
/**
 * True for what is left of a line that names nobody: a label ("Record:"), a table's word, a field
 * or a start time on its own, or the tail of "Page 1 of 2", whose 1 a month's heading dates.
 */
const namesNobody = (name: string): boolean =>
  name.endsWith(":") ||
  NOT_A_NAME.test(name) ||
  ONLY_FIELD.test(name) ||
  ONLY_CLOCK.test(name) ||
  /^of\s+\d+$/i.test(name);
/**
 * What is left of a line that had no opponent on it: its day, which is then not taken off as the
 * day, or its result's letter. With the start passed over, "8/30/2026 6:00 PM W 6-5" and "Sat 6:00
 * PM W 6-5" were games against teams called "8/30/2026" and "Sat". The month is one written as a
 * month (`MONTH_WORD`): "Mayhem 2" is a team.
 */
const NO_OPPONENT = new RegExp(
  `^(?:[wlt]|(?:${WEEKDAY_WORD},?\\s*)?(?:\\d[\\d/-]*(?:st|nd|rd|th)?|${MONTH_WORD}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?)?,?)$`,
  "i"
);

/**
 * `SAT 22 vs. Velocirabbits 9U W 6-5` and friends — one game per line, no delimiters.
 *
 * Null for a line that holds no game, or one that cannot be read without guessing, which the caller
 * hands back as skipped. Nothing that is not a name is left on the name: before this, of the pastes
 * tried against it, a status in brackets, a doubleheader's label, a bare "6pm", a field, a time
 * zone and a result that contradicted itself each stayed on the opponent, and each was a new team.
 */
const rowFromLine = (line: string, context: DateContext): ParsedGameRow | null => {
  let rest = line.trim();

  // What trails the opponent, in whatever order a site prints it: the status, which of the day's
  // games it is, where and when, and the result, the only part with a fixed shape. The status
  // comes off before the result is looked for: with "W 6-5 Final" still intact the score regex
  // cannot reach the numbers. Every status but "postponed" says the game was played.
  let played = false;
  let scores: { teamScore: number; opponentScore: number } | undefined;
  // The result letter is read with the numbers: it decides who won (`parseScorePair`).
  let lettered = false;
  // Two ages a year apart with no result letter may be the name's age range ("Majors 11-12"):
  // put back on the name below if the game is still to come, when it cannot be a result. A game
  // of today may be over, and one marked final was, so theirs stay a result.
  let ageSpan: string | undefined;
  for (let pass = 0; pass < 3; pass += 1) {
    for (let i = 0; i < 3 && STATUS_SUFFIX.test(rest); i += 1) {
      if (!/postponed\)?\s*$/i.test(rest)) played = true;
      rest = rest.replace(STATUS_SUFFIX, "").trim();
    }
    rest = withoutGameLabel(rest).replace(TRAILING_CLOCK, "").trim();
    // A field comes off only where a name is left before it: "vs. Diamond Jax" is a team.
    const unfielded = rest.replace(TRAILING_FIELD, "").trim();
    if (splitOpponent(unfielded).opponent && !/^(?:vs\.?|v\.?|@|at)$/i.test(unfielded)) {
      rest = unfielded;
    }
    if (scores) continue;
    const trailing = /\s((?:[wlt]\s*)?\d{1,3}\s*[-–—]\s*\d{1,3})(\s+tie)?\s*$/i.exec(rest);
    if (!trailing) continue;
    const written = trailing[1] ?? "";
    scores = readResult(`${written}${trailing[2] ?? ""}`);
    // A result that says two things, "T 5-3" or "5-3 Tie", is not a score and not a name either:
    // left on the line it was a team called "Storm T 5-3".
    if (!scores) return null;
    lettered = /^[wlt]/i.test(written);
    if (isAgeSpan(written) && trailing[2] === undefined) ageSpan = written;
    rest = rest.slice(0, trailing.index).trim();
  }

  // Then the date off the front, however it is written.
  let date: string | undefined;
  const leading =
    /^(?:(?:mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun)[a-z]*\.?,?\s+)?(\d{4}-\d{1,2}-\d{1,2}|[a-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\d{1,2}(?:st|nd|rd|th)?)\s+(.*)$/i.exec(
      rest
    );
  if (leading) {
    const candidate = parseScheduleDate(leading[1] ?? "", context);
    // Only consume the token if it really read as a date — "9U Rockets" must not lose its "9".
    if (candidate) {
      date = candidate;
      rest = (leading[2] ?? "").trim();
    }
  }

  if (
    ageSpan &&
    !played &&
    (date === undefined || context.today === undefined || date > context.today)
  ) {
    rest = `${rest} ${ageSpan}`;
    scores = undefined;
  }

  // The start, after the day: "6:00 PM", a bare "6pm" or "6 PM" (which stayed on the name, "6pm @
  // Ambush"), its time zone, "Noon", or a start not set yet before the marker, "TBD vs. Storm". Then
  // the game's own number.
  const start = LEADING_CLOCK.exec(rest);
  if (start) {
    // A zone's two letters are a state's as well, or a club's: "6:00 PM CT Bulldogs" is as likely
    // the CT Bulldogs, the team it was read as before a zone was read at all. Taken for the zone
    // only where the game's marker follows them, "6:00 PM CT vs. Bulldogs"; three letters, "EDT",
    // are no state's and always are.
    const after = rest.slice(start[0].length);
    const zone = /\s([ECMP]T)\s*$/.exec(start[0]);
    rest = zone && !marked(after) ? `${zone[1]} ${after}` : after;
  }
  rest = rest
    .replace(/^\d{1,2}:\d{2}\s*(?:am|pm)?\s*/i, "")
    .replace(LEADING_UNSET_START, "")
    .trim();
  // The game's own number comes off only before a marker, "Game 1 vs. Storm" or "Game 1 Comets vs
  // Rockets", or where it is set off from what follows, "Game 2: Storm": before a bare name it is
  // as likely the name's start, and "Game 7 Baseball" came in as a team called "Baseball".
  const unlabelled = rest.replace(LEADING_GAME_LABEL, "");
  if (marked(unlabelled) || /^\D+\d+\s*[:.)–-]\s/.test(rest)) rest = unlabelled;
  const { opponent, isHome } = splitOpponent(rest);
  if (!opponent) return null;

  // A game row carries at least one of: a date, a score, or a vs/@ marker. Without any of those
  // the line is prose, and calling it an opponent would import a sentence as a team.
  if (date === undefined && scores === undefined && isHome === undefined) return null;
  // After a marker a number is a team's name, "vs. 316"; with none it is the day.
  if (namesNobody(opponent) || (isHome === undefined && NO_OPPONENT.test(opponent))) return null;
  // A whole score still inside the name is a result this reader could not place ("6-5 in 8"), and
  // a name holding one is no team's.
  if (holdsScore(opponent)) return null;

  const dated = date ? { date } : {};
  const scored = scores ? { scoreA: scores.teamScore, scoreB: scores.opponentScore } : {};
  const inner = isHome === undefined ? [...opponent.matchAll(INNER_MARKER)] : [];
  const [marker] = inner;
  if (marker) {
    // Both sides named, as a league's own listing writes a game: "Comets vs Rockets 6-5" was one
    // team called "Comets vs Rockets". The score is in the order the sides were written; a result
    // letter says who won without saying which of the two it is about, and two markers name three
    // sides, so neither is read.
    const teamA = opponent.slice(0, marker.index).trim();
    const teamB = opponent.slice((marker.index ?? 0) + marker[0].length).trim();
    if (inner.length > 1 || lettered || !teamA || !teamB) return null;
    return { teamA, teamB, ...dated, ...scored };
  }
  // After its own marker, a second one names a third side: "vs. Comets vs Rockets". An "at" there
  // is as likely a place, or a word of the name, and stays.
  if (isHome !== undefined && opponent.search(INNER_MARKER) >= 0) return null;

  return { teamB: opponent, ...dated, ...scored };
};

/**
 * The last gate before anything is shown. Drops rather than guesses: a row missing a team goes,
 * a half-read score becomes "not played yet" rather than a phantom result, and an unreadable date
 * becomes no date. Mirrors `sanitizeScheduleImageResponse` so both importers accept the same rows.
 */
const sanitizeRows = (rows: ParsedGameRow[]): ParsedGameRow[] =>
  rows
    .slice(0, SCHEDULE_TEXT_MAX_GAMES)
    .map((row): ParsedGameRow | null => {
      const teamB = clampScheduleName(row.teamB);
      if (!teamB) return null;
      const teamA = row.teamA === undefined ? undefined : clampScheduleName(row.teamA);
      if (row.teamA !== undefined && !teamA) return null;

      const scoreA = clampScheduleScore(row.scoreA);
      const scoreB = clampScheduleScore(row.scoreB);
      const played = scoreA !== undefined && scoreB !== undefined;
      const date = clampScheduleDate(row.date);

      return {
        teamB,
        ...(teamA ? { teamA } : {}),
        ...(date ? { date } : {}),
        ...(row.stateA ? { stateA: row.stateA } : {}),
        ...(row.stateB ? { stateB: row.stateB } : {}),
        ...(played ? { scoreA, scoreB } : {}),
      };
    })
    .filter((row): row is ParsedGameRow => row !== null);

/**
 * Reads whatever was pasted. Each line is judged on its own, so a month header can sit in the
 * middle of a CSV and a stray blank line costs nothing.
 */
/**
 * A 0–0 against a game dated today or later is a schedule's placeholder, not a result. Tournament
 * sites print one against every game still to be played, and read as a score it is a tie nobody
 * played. The scores come off; the game stays, as the fixture it is. A game dated yesterday or
 * earlier keeps its 0–0 — by then it is a claim about a game that happened, a forfeit, say — and a
 * game with no date is not clearly in the past, so it is read as still to come.
 */
const withoutPlaceholderScore = (row: ParsedGameRow, today: string): ParsedGameRow => {
  if (row.scoreA !== 0 || row.scoreB !== 0) return row;
  if (row.date !== undefined && row.date < today) return row;
  const fixture: ParsedGameRow = { ...row };
  delete fixture.scoreA;
  delete fixture.scoreB;
  return fixture;
};

/** A row's cells as a header would be read, joined, for telling the same header come again. */
const headerKeys = (cells: string[]): string => cells.map(headerKey).join("|");

/**
 * A day written with commas in it at the front of a line, "Sat, Aug 22, 2026" or "August 22,
 * 2026", with the commas taken out, so that splitting the line at its commas leaves the day whole.
 * Split there, "Sat, Aug 22, 2026 vs. Velocirabbits W 6-5" was three cells and a game against a
 * team called "Sat", and "August 22, 2026,Storm,6,5" one against "2026".
 */
const DAY_WITH_COMMAS = new RegExp(
  `^(?:(${WEEKDAY_WORD}),\\s+(?=${MONTH_WORD}\\s+\\d))?(?:(${MONTH_WORD}\\s+\\d{1,2}(?:st|nd|rd|th)?),(\\s*\\d{4})(?!\\d))?`,
  "i"
);
const withDayUnsplit = (line: string, weekdays = true, years = true): string =>
  line.replace(
    DAY_WITH_COMMAS,
    (_whole, weekday?: string, day?: string, year?: string) =>
      `${weekday === undefined ? "" : `${weekday}${weekdays ? "" : ","} `}${day === undefined ? "" : `${day}${years ? " " : ","}${(year ?? "").trim()}`}`
  );

/** How a day starts: a number, or a month and nothing else (`MONTH_WORD`). */
const STARTS_A_DAY = new RegExp(`^(?:\\d|${MONTH_WORD}\\s)`, "i");
/**
 * A cell that is no team's name: empty, an aside, a year, a result or a day. The day is asked how
 * it starts first: `parseScheduleDate` goes by a word's first letters, and took "Mayhem 2", a
 * club's second team, for the second of May.
 */
const namesNoTeam = (cell: string): boolean =>
  !cell ||
  isAsideCell(cell) ||
  /^\d{4}$/.test(cell) ||
  readResult(cell) !== undefined ||
  (STARTS_A_DAY.test(cell) && parseScheduleDate(cell, { year: 2000 }) !== undefined);

/**
 * A line's cells between commas. Under no header the day at its front is kept whole
 * (`withDayUnsplit`), since nothing else says which commas are the day's own. Under a header the
 * columns it names say so: the day's commas are taken for the day's own only as far as that puts a
 * name in every column the header gives a team, first where the row then has as many cells as the
 * header. Kept whole before the header was asked, "Sat, Aug 22, Storm, W 6-5" under "Day, Date,
 * Opponent, Result" lost its Day column and was a game against "Sat, Aug 22, Storm,", and any four
 * digits after the date, a game's number under "Date,Game,Opponent,Result", were taken for its year.
 */
const cellsBetweenCommas = (line: string, header: ColumnMap | null, width: number): string[] => {
  const whole = splitCells(withDayUnsplit(line), ",");
  if (!header) return whole;
  const teams = header.kind === "schedule" ? [header.opponent] : [header.teamA, header.teamB];
  const fits = [
    splitCells(line, ","),
    splitCells(withDayUnsplit(line, false), ","),
    splitCells(withDayUnsplit(line, true, false), ","),
    whole,
  ].filter((cells) => teams.every((at) => !namesNoTeam(cellAt(cells, at))));
  return fits.find((cells) => cells.length === width) ?? fits[0] ?? whole;
};

/** `today` is only ever passed by a test; the app reads the clock. */
export const parseScheduleText = (
  text: string,
  today: string = todayIsoDay()
): ParsedScheduleText => {
  const delimiter = text.includes("\t") ? "\t" : ",";
  // Between tabs a line keeps its tabs: a blank first cell is a leading tab, and trimming it off
  // shifted every cell of the row one column left. Spaces still come off its ends.
  const lines = text
    .split(/\r?\n/)
    .map((line) => (delimiter === "\t" ? line.replace(/^ +| +$/g, "") : line.trim()));

  const context: DateContext = { today };
  const games: ParsedGameRow[] = [];
  const skipped: string[] = [];
  const subjects = new Set<string>();
  let map: ColumnMap | null = null;
  /** The header as written, to know it when it comes again; undefined under guessed columns. */
  let headerWritten: string | undefined;
  /** How many columns the header named. */
  let headerWidth = 0;
  /** The columns were guessed from the first row's cells rather than named by a header. */
  let positional = false;

  /** Keeps a row, and its date's month and year for the dates after it (`contextYear`). */
  const keep = (row: ParsedGameRow) => {
    games.push(row);
    if (!row.date || context.year === undefined) return;
    const year = Number(row.date.slice(0, 4));
    if (year < context.year) return;
    context.year = year;
    context.lastMonth = Number(row.date.slice(5, 7));
  };

  lines.forEach((cellsLine) => {
    // The line as words, for everything but its cells.
    const line = cellsLine.trim();
    if (!line) return;

    const monthYear = MONTH_YEAR.exec(line);
    const month = monthYear ? monthOf(monthYear[1] ?? "") : undefined;
    if (monthYear && month !== undefined) {
      context.month = month;
      context.year = Number(monthYear[2]);
      context.lastMonth = month;
      return;
    }
    // A month's heading with no year ("January" after "December 2026") turns the year with it.
    const monthAlone = /^[a-z]{3,9}$/i.test(line) ? monthOf(line) : undefined;
    if (monthAlone !== undefined && context.year !== undefined) {
      context.year = contextYear(monthAlone, context);
      context.month = monthAlone;
      context.lastMonth = monthAlone;
      return;
    }
    if (/^\d{4}$/.test(line)) {
      context.year = Number(line);
      return;
    }

    const readWhole = (written = line) => {
      const row = rowFromLine(written, context);
      if (row) keep(row);
      else skipped.push(line);
    };

    const cells =
      delimiter === ","
        ? cellsBetweenCommas(cellsLine, positional ? null : map, headerWidth)
        : splitCells(cellsLine, delimiter);
    if (cells.length >= 2) {
      if (!map) {
        const header = readHeader(cells);
        if (header) {
          map = header;
          headerWritten = headerKeys(cells);
          headerWidth = cells.length;
          return;
        }
        map = positionalMap(cells);
        positional = map !== null;
        if (!map) {
          // Too few cells for a table: a line with a comma in it, "Sat, 8/22/2026 vs. Storm", whose
          // weekday is passed over as an aside and leaves one cell, which is read as the line it
          // is. Handed back as skipped, every line of a schedule that writes its days that way was
          // lost.
          readWhole(cells.filter((cell) => !isAsideCell(cell.trim())).join(" "));
          return;
        }
      }
      // The header again, where a site prints one for each week or page: it is no game. Read once
      // and then as a row, it was a game between "Home Team" and "Away Team", or one against a
      // team called "Opponent". Only the same header, cell for cell: a row of data can hold two of
      // a header's words ("Storm,Home,Final") and is still a game.
      if (headerWritten !== undefined && headerKeys(cells) === headerWritten) return;
      const columns: ColumnMap = map;
      let row =
        columns.kind === "schedule"
          ? rowFromCells(cells, columns, context)
          : matchupFromCells(cells, columns, context);
      // Where the columns were guessed, a row laid out another way can put a start time or a field
      // where the first row had its opponent; that is no team, and the row is handed back.
      if (positional && row && isAsideCell(row.teamB)) row = null;

      if (columns.kind === "schedule" && row && columns.subject !== undefined) {
        // A Team column names *this row's* team. Without copying it onto the row, a multi-team
        // export would reach the review table with no team at all and every game would be
        // credited to whichever single name was typed into "whose schedule is this?".
        const subject = cellAt(cells, columns.subject).trim();
        if (subject) {
          subjects.add(subject);
          row = { ...row, teamA: subject };
        }
      }

      // A comma inside a schedule line ("August 22, 2026 vs. X W 6-5") splits into things that
      // look like cells but aren't; the giveaway is an opponent that still holds a marker or a
      // score. Re-read those as a line rather than importing the prose as a team name.
      if (row && looksUnparsed(row)) {
        readWhole();
        return;
      }

      if (row) keep(row);
      else skipped.push(line);
      return;
    }

    readWhole();
  });

  // A "team" column is only a subject if every row agrees; mixed values mean it names both sides.
  const named = subjects.size === 1 ? clampScheduleName([...subjects][0]) : "";
  return {
    ...(named ? { subjectTeam: named } : {}),
    games: sanitizeRows(games).map((row) => withoutPlaceholderScore(row, today)),
    skipped,
  };
};
