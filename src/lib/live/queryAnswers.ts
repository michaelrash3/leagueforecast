import { GC_PAIRING_EVIDENCE_LABEL } from "../gcPairingEvidence";
import { RULE_ASIDES, type AgelessSetAside } from "../agelessAsides";
import type { AgelessAside } from "../agelessQueue";
import type { AgelessGroup } from "../agelessSitting";
import type { ModelCheckAnswer, ScoutBacktestResult } from "../scoutBacktest";
import { CLOSED_LEVEL_CHECK } from "./closedLevelRecord";
import { coerceNamedCheck } from "../teamRankings/namedGames";
import { SEASON_SEGMENT_ORDER } from "../teamRankings/seasons";
import type { RenameChoice } from "../teamRankings";
import { coerceCommand, everyOne, oneAgeless } from "./commands";
import { FIRST_ASIDES } from "./agelessSearchHit";
import type { AgelessSearchAnswer, AnswerOf, FoldCounts, QueryAnswer, QueryKind } from "./queries";
import { clubOptionsOf, fillPlanOf, leagueBridgeAnswerOf, startAnswerOf } from "./leagueAnswers";
import { fits, type Shape } from "./shapes";

/*
 * The device's reader of the answers the edit function sends to its questions (`queries.ts`):
 * apart from the questions' answerer, which is the server's and holds the pool's heavier code
 * (Pool health's lists, the model check, the import's), so the live page downloads only what reads
 * an answer back. Nothing in an answer is taken on trust.
 */

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isString = (value: unknown): value is string =>
  typeof value === "string" && value !== "";

export const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const foldOf = (raw: Record<string, unknown>): FoldCounts | null =>
  isCount(raw.games) && isCount(raw.dropped) && raw.dropped <= raw.games
    ? { games: raw.games, dropped: raw.dropped }
    : null;

/** A club a rename could mean (`RenameChoice`), or null. */
const renameChoiceOf = (raw: unknown): RenameChoice | null =>
  isRecord(raw) &&
  isString(raw.id) &&
  typeof raw.name === "string" &&
  typeof raw.detail === "string" &&
  Object.keys(raw).length === 3
    ? { id: raw.id, name: raw.name, detail: raw.detail }
    : null;

/** A game a Pool health list names (`HealthGame`). */
const HEALTH_GAME: Shape = {
  record: {
    id: "id",
    date: { optional: "string" },
    teamAId: "id",
    teamBId: "id",
    // Any number, as the pool keeps them: a score typed by hand may be in halves.
    teamAScore: { optional: "number" },
    teamBScore: { optional: "number" },
    year: { nullable: "count" },
    filers: { list: "id" },
  },
};

/** A what-if's curve (`WhatIfCurve`): a club's place and rating at each margin of the fixture. */
const WHAT_IF_CURVE: Shape = {
  record: {
    gameId: "id",
    forTeamId: "id",
    points: { list: { record: { margin: "number", rank: "count", rating: "number" } } },
    winRecord: "string",
    lossRecord: "string",
    rankedCount: "count",
  },
};

/** The copy's refresh as the Import tab reads it (`ImportStatus`). */
const IMPORT_STATUS: Shape = {
  record: {
    due: {
      record: {
        ageLevels: { list: "count" },
        heldBack: "count",
        label: "string",
        catchUp: "boolean",
        cadence: { oneOf: ["daily", "rotation"] },
        agelessTotal: "count",
        teams: "count",
        agelessDue: "count",
      },
    },
    // Optional: a server from before "Refresh now" says nothing of it, and the card offers none.
    refreshNow: {
      optional: { record: { teams: "count", heldBack: "count", again: "boolean" } },
    },
    refreshed: { list: { record: { level: "count", day: "string" } } },
    orgs: { record: { orgs: "count", teams: "count", aged: "count", waitingAged: "count" } },
    agelessIds: { list: "string" },
    rosterIds: { list: "string" },
  },
};

/** What archiving a year would keep and take (`yearArchivePreview`). */
const YEAR_ARCHIVE_PREVIEW: Shape = {
  record: {
    preview: {
      record: {
        tables: { list: { record: { name: "string", rows: "count" } } },
        droppedGames: "count",
        droppedTeams: "count",
        archivedLeagueGames: "count",
        unranked: { list: { record: { name: "string", games: "count" } } },
      },
    },
  },
};

/** What deleting a year would take (`yearDeletePreview`). */
const YEAR_DELETE_PREVIEW: Shape = {
  record: {
    preview: {
      record: {
        pages: { list: "string" },
        droppedGames: "count",
        droppedTeams: "count",
        unlinkedTeams: "count",
        tables: "count",
        leagueSeasons: "count",
      },
    },
  },
};

/** A count or a number with no end: JSON writes `Infinity` as null, which is read back as it. */
const UNBOUNDED: Shape = { nullable: "number" };
const unbounded = (value: number | null): number => (value === null ? Infinity : value);

/** One run of the model check (`ScoutBacktestResult`), without the errors kept to compare runs. */
const BACKTEST_RESULT: Shape = {
  record: {
    sampleSize: "count",
    meanAbsoluteError: { nullable: "number" },
    baselineError: { nullable: "number" },
    winnerAccuracy: { nullable: "number" },
    crossAgeSamples: "count",
    crossAgeError: { nullable: "number" },
    fittedAgeGapRuns: "number",
    ageGapPrior: "number",
    recencyKey: "string",
    cap: UNBOUNDED,
    buckets: {
      list: {
        record: {
          fromDays: "number",
          toDays: UNBOUNDED,
          label: "string",
          sampleSize: "count",
          meanAbsoluteError: { nullable: "number" },
          baselineError: { nullable: "number" },
          winnerAccuracy: { nullable: "number" },
        },
      },
    },
    span: {
      nullable: {
        record: { trainFrom: "string", trainTo: "string", testFrom: "string", testTo: "string" },
      },
    },
    trainSize: "count",
    unratedSides: "count",
    ratedError: { nullable: "number" },
    ratedSamples: "count",
    meanAbsolutePrediction: { nullable: "number" },
    trainComponents: "count",
    largestComponent: "count",
    splitSamples: "count",
    residuals: {
      list: {
        record: {
          gameId: "id",
          daysAfter: "number",
          predicted: "number",
          actual: "number",
          error: "number",
          baseline: "number",
          connected: "boolean",
        },
      },
    },
  },
};
const IMPROVEMENT: Shape = {
  nullable: {
    record: { value: UNBOUNDED, by: "number", standardError: "number", samples: "count" },
  },
};
const MODEL_CHECK: Shape = {
  record: {
    answer: {
      nullable: {
        record: {
          result: BACKTEST_RESULT,
          gaps: { list: BACKTEST_RESULT },
          caps: { list: BACKTEST_RESULT },
          betterGap: IMPROVEMENT,
          betterCap: IMPROVEMENT,
          // Optional: a server that predates the re-measure sends none, which reads as null.
          closedLevels: { optional: { nullable: CLOSED_LEVEL_CHECK } },
        },
      },
    },
  },
};

type Wire<T> = { [K in keyof T]: T[K] extends number ? number | null : T[K] };

/**
 * The model check as a device reads it: of its shape, and with every number that has no end (the
 * uncapped run's cap, the last bucket's end, a better cap that is no cap) its own again, where JSON
 * had written it as null.
 */
const modelCheckOf = (raw: Record<string, unknown>): AnswerOf<"model.check"> | null => {
  if (!fits(raw, MODEL_CHECK)) return null;
  const sent = (raw as { answer: Wire<ModelCheckAnswer> | null }).answer;
  if (!sent) return { kind: "model.check", answer: null };
  const run = (one: Wire<ScoutBacktestResult>): ScoutBacktestResult => ({
    ...(one as ScoutBacktestResult),
    cap: unbounded(one.cap),
    buckets: one.buckets.map((bucket) => ({
      ...bucket,
      toDays: unbounded(bucket.toDays as number | null),
    })),
  });
  const better = (one: ModelCheckAnswer["betterCap"]) =>
    one && { ...one, value: unbounded(one.value as number | null) };
  return {
    kind: "model.check",
    answer: {
      result: run(sent.result as Wire<ScoutBacktestResult>),
      gaps: sent.gaps.map((one) => run(one as Wire<ScoutBacktestResult>)),
      caps: sent.caps.map((one) => run(one as Wire<ScoutBacktestResult>)),
      betterGap: better(sent.betterGap),
      betterCap: better(sent.betterCap),
      closedLevels: sent.closedLevels ?? null,
    },
  };
};

/** What Pool health shows as it opens, and the answers its lists leave out. */
const HEALTH_SUMMARY: Shape = {
  record: {
    summary: {
      record: {
        holdings: {
          list: {
            record: {
              year: { optional: "count" },
              pages: "count",
              teams: "count",
              games: "count",
              emptied: "boolean",
            },
          },
        },
        datedAhead: { list: HEALTH_GAME },
        implausible: { list: { record: { game: HEALTH_GAME, margin: "number" } } },
        suspected: {
          list: {
            record: {
              teamId: "id",
              name: "string",
              city: { optional: "string" },
              state: { optional: "string" },
              ahead: "count",
              implausible: "count",
              played: "count",
              gcTeamIds: { list: "id" },
              gameIds: { list: "id" },
            },
          },
        },
        clubs: { dictionary: { record: { name: "string", gcId: { optional: "id" } } } },
        // Optional: a server from before the clubs taken off were kept says nothing of them.
        removed: {
          optional: {
            list: {
              record: {
                teamId: "id",
                name: "string",
                gcTeamIds: { list: "id" },
                on: "string",
                reasons: { list: "string" },
              },
            },
          },
        },
      },
    },
    answers: {
      record: { ageRight: { list: "id" }, realClubs: { list: "id" }, keptApart: { list: "id" } },
    },
  },
};

const GC_RECORD: Shape = { record: { win: "count", loss: "count", tie: "count" } };

/** A side known only by name, as the leaders with few outside games name one (`FewOutsideSide`). */
const FEW_OUTSIDE_SIDE = { teamId: "id", name: "string", rated: "count" } as const;

/** The leaders with few outside games and their groups (`FewOutsideList`). */
const FEW_OUTSIDE: Shape = {
  record: {
    leaders: {
      list: {
        record: {
          teamId: "id",
          name: "string",
          pageId: "id",
          page: "string",
          year: { nullable: "count" },
          segment: { nullable: { oneOf: SEASON_SEGMENT_ORDER } },
          state: { optional: "string" },
          stateRank: { nullable: "count" },
          rank: "count",
          record: "string",
          group: "count",
          opponents: { list: { record: { ...FEW_OUTSIDE_SIDE, games: "count" } } },
        },
      },
    },
    groups: {
      list: {
        record: {
          sides: "count",
          pulled: "count",
          byHand: "count",
          nameOnly: "count",
          slots: "count",
          outside: "count",
          toFind: { list: { record: FEW_OUTSIDE_SIDE } },
          byHandSides: { list: { record: FEW_OUTSIDE_SIDE } },
        },
      },
    },
  },
};

/** What Pool health shows once asked to look harder: its numbers and its lists. */
const HEALTH_INSPECT: Shape = {
  record: {
    health: {
      record: {
        games: "count",
        played: "count",
        teams: "count",
        clubs: "count",
        nameOnly: "count",
        placeholders: "count",
        standInGames: "count",
        standInPlayed: "count",
        undated: "count",
        futureDated: "count",
        tidied: "boolean",
      },
    },
    settleable: "count",
    toPullCount: "count",
    // Optional: a server from before the list says nothing of it, and the card draws none.
    fewOutside: { optional: FEW_OUTSIDE },
    lists: {
      record: {
        toPull: {
          list: {
            record: {
              teamId: "id",
              name: "string",
              games: "count",
              played: "count",
              states: { list: "string" },
              levels: { list: "count" },
              years: { list: "count" },
              namedBy: { list: "string" },
            },
          },
        },
        duplicates: {
          list: {
            record: {
              fromTeamId: "id",
              fromTeamName: "string",
              fromSeason: "string",
              toTeamId: "id",
              toTeamName: "string",
              toSeason: "string",
              fromGcId: "id",
              toGcId: "id",
              evidence: { list: { oneOf: Object.keys(GC_PAIRING_EVIDENCE_LABEL) } },
              sameName: "boolean",
              confidence: { oneOf: ["strong", "likely"] },
              kind: { oneOf: ["next-season", "same-season"] },
            },
          },
        },
        twins: {
          list: {
            record: {
              fromTeamId: "id",
              fromTeamName: "string",
              toTeamId: "id",
              toTeamName: "string",
              fromGcId: "id",
              toGcId: "id",
              fromRecord: { optional: GC_RECORD },
              toRecord: { optional: GC_RECORD },
              fromPlayers: { optional: "count" },
              toPlayers: { optional: "count" },
              shared: {
                list: {
                  record: {
                    date: "string",
                    startTs: "string",
                    opponentName: "string",
                    ownScore: "count",
                    opponentScore: "count",
                  },
                },
              },
            },
          },
        },
        twice: {
          list: {
            record: {
              teamId: "id",
              teamName: "string",
              date: "string",
              own: "count",
              opponent: "count",
              games: {
                list: {
                  record: {
                    gameId: "id",
                    opponentId: "id",
                    opponentName: "string",
                    startTs: "string",
                  },
                },
              },
              minutesApart: "number",
              wide: { optional: "boolean" },
            },
          },
        },
        wrongAge: {
          list: {
            record: {
              teamId: "id",
              name: "string",
              state: { optional: "string" },
              year: "count",
              gcTeamIds: { list: "id" },
              filed: "count",
              suggested: "count",
              reason: { oneOf: ["name", "opponents"] },
              opponentsAtSuggested: "count",
              opponentsKnown: "count",
              weeks: "count",
            },
          },
        },
      },
    },
  },
};

/**
 * An answer of a kind whose every field the shape names, as sent once it fits: the shape is the
 * type said as data, which is what makes reading it as the type sound.
 */
const ofShape = <K extends QueryKind>(raw: Record<string, unknown>, shape: Shape) =>
  fits(raw, shape) ? (raw as unknown as AnswerOf<K>) : null;

/**
 * Pool health's look, of its shape, and with every leader's group one the list holds: a leader
 * pointing past them is a list the card could not draw, and is refused whole.
 */
const inspectOf = (raw: Record<string, unknown>): AnswerOf<"health.inspect"> | null => {
  const read = ofShape<"health.inspect">(raw, HEALTH_INSPECT);
  const few = read?.fewOutside;
  return few && few.leaders.some(({ group }) => group >= few.groups.length) ? null : read;
};

/** What may stand between a team found by search and the queue (`AgelessAside`), every one. */
const ASIDES: Record<AgelessAside, true> = {
  dropped: true,
  named: true,
  "high-school": true,
  "short-roster": true,
  "left-alone": true,
  "no-team-name": true,
  "made-up": true,
  "no-games": true,
  "no-age-named": true,
};

const AGELESS_GROUPS: Shape = {
  list: {
    record: {
      rule: { record: { id: "id", label: "string", because: "string" } },
      count: "count",
      examples: { list: "string" },
    },
  },
};

/**
 * How many rows each of the queue's rules set aside (`AgelessSetAside`), or null for a list that
 * is not one. A server from before the counts sends none, which is read as none set aside. A reason
 * this build has no words for, a newer server's, is left out rather than the card refused: the
 * count it carries is about rows this build would show on the queue anyway.
 */
const setAsideOf = (raw: unknown): AgelessSetAside | null => {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const read: AgelessSetAside = [];
  for (const one of raw) {
    if (!isRecord(one) || typeof one.aside !== "string" || !isCount(one.count)) return null;
    const aside = RULE_ASIDES.find((known) => known === one.aside);
    if (aside) read.push({ aside, count: one.count });
  }
  return read;
};

/** The card at a sitting, every entry read back exactly as storage keeps one (`oneAgeless`). */
const agelessQueueOf = (raw: Record<string, unknown>): AnswerOf<"ageless.queue"> | null => {
  const batch = everyOne(raw.batch, oneAgeless);
  const setAside = setAsideOf(raw.setAside);
  if (
    !batch ||
    !setAside ||
    !isCount(raw.listed) ||
    !isCount(raw.waiting) ||
    !fits(raw.groups, AGELESS_GROUPS)
  )
    return null;
  return {
    kind: "ageless.queue",
    listed: raw.listed,
    waiting: raw.waiting,
    batch,
    groups: raw.groups as AgelessGroup[],
    setAside,
  };
};

/**
 * A hit of a search, its reason read from either field (`FIRST_ASIDES`). A reason this build has no
 * words for, in either, reads as none: the row is drawn with no note, as an older build draws the
 * later reasons, and the next reason a server adds cannot refuse every search on this one.
 */
const agelessHit = (raw: unknown): AgelessSearchAnswer["hits"][number] | null => {
  if (!isRecord(raw)) return null;
  const entry = oneAgeless(raw.entry);
  if (!entry) return null;
  const { aside, setAsideBy } = raw;
  if (aside !== undefined && typeof aside !== "string") return null;
  if (setAsideBy !== undefined && typeof setAsideBy !== "string") return null;
  const first = FIRST_ASIDES.find((known) => known === aside);
  const later =
    typeof setAsideBy === "string" && Object.prototype.hasOwnProperty.call(ASIDES, setAsideBy)
      ? (setAsideBy as AgelessAside)
      : undefined;
  return { entry, ...(first ? { aside: first } : {}), ...(later ? { setAsideBy: later } : {}) };
};

const agelessSearchOf = (raw: Record<string, unknown>): AnswerOf<"ageless.search"> | null => {
  const hits = everyOne(raw.hits, agelessHit);
  return hits && isCount(raw.total) && raw.total >= hits.length
    ? { kind: "ageless.search", total: raw.total, hits }
    : null;
};

const agelessClearPlanOf = (raw: Record<string, unknown>): AnswerOf<"ageless.clearPlan"> | null =>
  fits(raw, {
    record: {
      teamIds: { list: "id" },
      byRule: { list: { record: { label: "string", count: "count" } } },
    },
  })
    ? {
        kind: "ageless.clearPlan",
        teamIds: [...(raw.teamIds as string[])],
        byRule: (raw.byRule as { label: string; count: number }[]).map(({ label, count }) => ({
          label,
          count,
        })),
      }
    : null;

/** The server's checks of named games, each read back (`coerceNamedCheck`), or none. */
const namedChecksOf = (raw: Record<string, unknown>): AnswerOf<"games.check"> | null => {
  if (raw.checks === null) return { kind: "games.check", checks: null };
  const checks = everyOne(raw.checks, coerceNamedCheck);
  return checks ? { kind: "games.check", checks } : null;
};

/**
 * The commands an approval sends back as an edit, read as any command is (`coerceCommand`): all of
 * them, or none.
 */
const agesPlanOf = (raw: Record<string, unknown>): AnswerOf<"ages.plan"> | null => {
  const commands = everyOne(raw.commands, (one) => coerceCommand(one));
  const changed = raw.changedTeamIds;
  if (!commands || !fits(changed, { list: "id" }) || !isCount(raw.moved) || !isCount(raw.failed))
    return null;
  return {
    kind: "ages.plan",
    commands,
    changedTeamIds: [...(changed as string[])],
    moved: raw.moved,
    failed: raw.failed,
  };
};

/**
 * An answer as a device reads one the server sent, for the question it asked: of that kind and that
 * shape, or null. Nothing in it is taken on trust.
 */
export const coerceQueryAnswer = <K extends QueryKind>(
  raw: unknown,
  kind: K
): AnswerOf<K> | null => {
  if (!isRecord(raw) || raw.kind !== kind) return null;
  let answer: QueryAnswer | null = null;
  switch (kind) {
    case "health.summary":
      return ofShape<K>(raw, HEALTH_SUMMARY);
    case "health.inspect":
      return inspectOf(raw) as AnswerOf<K> | null;
    case "health.toPull":
    case "ageless.file":
      return ofShape<K>(raw, { record: { csv: "string" } });
    case "ageless.queue":
      return agelessQueueOf(raw) as AnswerOf<K> | null;
    case "ageless.search":
      return agelessSearchOf(raw) as AnswerOf<K> | null;
    case "ageless.clearPlan":
      return agelessClearPlanOf(raw) as AnswerOf<K> | null;
    case "ages.plan":
      return agesPlanOf(raw) as AnswerOf<K> | null;
    case "games.find":
      return ofShape<K>(raw, { record: { gameId: { nullable: "id" } } });
    case "games.check":
      return namedChecksOf(raw) as AnswerOf<K> | null;
    case "league.bridge": {
      const read = leagueBridgeAnswerOf({ bridge: raw.bridge, candidates: raw.candidates });
      if (read) answer = { kind: "league.bridge", ...read };
      break;
    }
    case "league.clubs": {
      const clubs = clubOptionsOf(raw.clubs);
      if (clubs) answer = { kind: "league.clubs", clubs };
      break;
    }
    case "league.start": {
      const read = startAnswerOf({
        pages: raw.pages,
        clubs: raw.clubs,
        draft: raw.draft,
        ...(raw.page === undefined ? {} : { page: raw.page }),
        ...(raw.picked === undefined ? {} : { picked: raw.picked }),
        ...(raw.org === undefined ? {} : { org: raw.org }),
      });
      if (read) answer = { kind: "league.start", ...read };
      break;
    }
    case "league.fill": {
      const plan = fillPlanOf(raw.plan);
      if (plan) answer = { kind: "league.fill", plan };
      break;
    }
    case "scouting.whatIf":
      return ofShape<K>(raw, { record: { curve: { nullable: WHAT_IF_CURVE } } });
    case "model.check":
      return modelCheckOf(raw) as AnswerOf<K> | null;
    case "import.status":
      return ofShape<K>(raw, IMPORT_STATUS);
    case "year.archivePreview":
      return ofShape<K>(raw, YEAR_ARCHIVE_PREVIEW);
    case "year.deletePreview":
      return ofShape<K>(raw, YEAR_DELETE_PREVIEW);
    case "year.list":
      return ofShape<K>(raw, {
        record: {
          years: {
            list: {
              record: {
                year: "count",
                pages: "count",
                games: "count",
                teams: "count",
                archives: "count",
              },
            },
          },
        },
      });
    case "merge.preview": {
      const fold = foldOf(raw);
      if (fold && typeof raw.found === "boolean")
        answer = { kind: "merge.preview", found: raw.found, ...fold };
      break;
    }
    case "rename.preview": {
      const fold = foldOf(raw);
      const into = raw.into;
      if (!fold || typeof raw.name !== "string") break;
      if (into === null) {
        answer = { kind: "rename.preview", name: raw.name, into: null, ...fold };
      } else if (isRecord(into) && isString(into.id) && typeof into.name === "string") {
        // The clubs to pick from, from a server that lists them: each as the page draws one.
        const choices = raw.choices === undefined ? [] : everyOne(raw.choices, renameChoiceOf);
        if (choices === null) break;
        answer = {
          kind: "rename.preview",
          name: raw.name,
          into: { id: into.id, name: into.name },
          ...fold,
          ...(choices.length > 0 ? { choices } : {}),
        };
      }
      break;
    }
  }
  return answer as AnswerOf<K> | null;
};
