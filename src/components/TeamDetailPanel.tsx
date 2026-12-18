import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  countedInWindow,
  countsTowardRating,
  gamesForTeam,
  gcSeasonLabel,
  isScoutGamePlayed,
  namesTbd,
  normalizeState,
  playsItself,
  rankingPoolGroupIds,
  scoreSeenBy,
  startsWithinTheHour,
  teamNameKey,
  seasonsOf,
  teamRecordInPool,
  type AgeGroup,
  type GcAgeSource,
  type GcTeamLink,
  type RenameChoice,
  type ScoutGame,
  type ScoutRankingRow,
  type ScoutTeam,
  type SeasonSegment,
} from "../lib/teamRankings";
import { ageGroupYear, inSegment, MAX_AGE_LEVEL, MIN_AGE_LEVEL } from "../lib/teamRankings/seasons";
import { formOf } from "../lib/clubForm";
import { describeRoster, rosterStanding } from "../lib/gcRoster";
import { coachesOf } from "../lib/gcStaff";
import { agoLabel, byGameTime, dayAndTime, formatIsoDayShort, todayIsoDay } from "../lib/date";
import { formatBoardRating } from "../lib/boardRating";
import type { MyTeamGlance } from "../lib/myTeamGlance";
import { TeamSearchSelect } from "./TeamSearchSelect";
import { TEAM_PANEL_ID } from "./teamPanelId";
import { WhatIf, WhatIfButton } from "./teamRankings/WhatIf";
import { button, card, focusRing, pill, tapArea, textRole } from "../styles/tokens";

/** The panel's element id, for a list elsewhere on the page that opens a team to scroll to it. */
export { TEAM_PANEL_ID };

/**
 * What a screen reader hears for Not this team: the words on the button first, then which games it
 * takes off which club, since the words alone, beside an opponent's name, read as a remark about
 * the opponent and say nothing of a press taking more than the one game.
 */
const notThisTeamLabel = (
  club: string,
  opponent: string,
  date: string | undefined,
  games: number
): string =>
  games > 1
    ? `Not this team: take the ${games} games ${opponent} filed here by this name off ${club}`
    : `Not this team: take the game with ${opponent}${date ? ` on ${formatIsoDayShort(date)}` : ""} off ${club}`;

type TeamDetailPanelProps = {
  team: ScoutTeam;
  /** Every game in the roster's world, so games outside this season can be counted too. */
  allGames: ScoutGame[];
  ageGroupId: string;
  ageGroupName: string;
  /** Every age group, so the pool this page rates can be worked out. */
  ageGroups: AgeGroup[];
  /**
   * The half of the year the board behind this panel is showing, or nothing for the whole year.
   *
   * It is here because the record in this panel has to be the record in that row, and the row's is
   * over the half the board was fitted on.
   */
  segment?: SeasonSegment;
  teamNameById: Map<string, string>;
  /**
   * How League Standings reaches this club on the page, if it does. By `"name"` — its roster's
   * name, a guess, or picks that clash — the name is the link, so it is not ours to change. By
   * `"pick"` alone the link is the club's id, which a new name keeps.
   */
  leagueLink?: "name" | "pick";
  /**
   * Renames the club, or folds it into the club already under the name. Where several clubs are
   * under it and the name does not say which (`renameChoices`), nothing is changed and they are
   * answered instead: the panel asks which is meant, and calls again with the one picked.
   */
  onRename: (
    nextName: string,
    intoId?: string
  ) => void | Promise<readonly RenameChoice[] | undefined | void>;
  /** Two letters, or empty to clear it. */
  /** Sets the club's state, or clears it for ""; false when the store would not keep it. */
  onSetState: (state: string) => boolean;
  /** Takes one GameChanger id off this team, undoing a pairing that turned out to be wrong. */
  onUnlinkGc: (gcTeamId: string) => void;
  /** Folds this team into another — the "same team as" the pull could only propose. */
  onMergeInto: (intoTeamId: string) => void;
  /**
   * The level this club is filed at in the page's year, and the level somebody set here if they
   * did. Absent for a club with no GameChanger link that year, whose level is read off its games.
   */
  age?: { level?: number; pinned?: { level: number; was?: number } };
  /** Files the club at another level from now on (`setClubAge`), and keeps it there. */
  onSetAge?: (level: number) => void;
  /** Takes back a level set here, putting the club back where it had been filed. */
  onClearAge?: () => void;
  /**
   * "Not this team", beside each game the club has only because a name on another club's schedule
   * was matched to it: `offered` says which games those are (`filedByNameOn`, or what the live
   * card says of a game it no longer carries the rows of), and `onRefuse` takes one off the club.
   */
  notThisTeam?: { offered: (game: ScoutGame) => boolean; onRefuse: (game: ScoutGame) => void };
  /** Teams this one could be folded into: everyone else on the page, likeliest club first. */
  mergeCandidates: MergeCandidate[];
  onClose: () => void;
  /**
   * Nothing on the panel changes the club: the live board's (`LiveClubPanel`), which reads a
   * published card and has no copy to write to. What the club is, its age, its record and its games
   * are shown; renaming, unlinking, setting an age or state and folding are not.
   */
  readOnly?: boolean;
  /**
   * What each counted game did to the club's rating on the board on screen, worked out on the live
   * board from the club's card and that board (`gameBreakdown`, `gameWords`): a line above the
   * list splitting the rating into its games and its record, the key to the two figures, and each
   * game's clauses by the game's id. Drawn only under a counted W, L or T row, so a game still to
   * come, one set not to count, one against the club's own name or one outside the half on screen
   * never carries one. Left out wherever the lines do not add up to the board's own row, and on
   * this device's own page, which has no published board to explain; the panel is then exactly as
   * it was.
   */
  gameNotes?: {
    headline: string;
    key: string;
    byGame: ReadonlyMap<string, readonly string[]>;
  };
  /**
   * A club's row on the board behind the panel, for each game's What if, worked out from the
   * ratings shown (`WhatIf`). Absent, or either club without a row, and the game has none.
   */
  ratingRowOf?: (teamId: string) => ScoutRankingRow | undefined;
  /**
   * Whether the club is watched on this page, and the way to watch it or stop (`watchList.ts`),
   * handed the club as the panel has it, whose GameChanger ids it is kept by.
   */
  watch?: { on: boolean; full: boolean; onToggle: (name: string, club: ScoutTeam) => void };
  /**
   * Whether the club is the page's own, and the way to mark it so or take the mark off, handed the
   * club's name for the line that says what was done.
   *
   * The Full Rankings table has this button on every row, and it was the only place that did. A
   * row is a club with a game on the page, so a club with none yet (a league's team before its
   * first score, a GameChanger club whose schedule is still to come) could be found by Find a team
   * and opened here, and not be marked: the page then offered it no My Team card and no "Use my
   * team" for its schedule, which is what the mark is for before a season starts. Left out where
   * the page takes no edits.
   */
  mine?: { on: boolean; onToggle: (name: string) => void };
  /**
   * Where the club stands on the board on screen, as its rows place it (`myTeamGlance`): on the
   * page's whole board and among its state's clubs there. Absent for a club the board does not
   * list, which the panel then gives no place.
   */
  standing?: ClubStanding;
};

/** A club's place on a board, nationally and in its state, as the My Team card says it. */
export type ClubStanding = Pick<
  MyTeamGlance,
  "nationalRank" | "nationalOf" | "state" | "stateRank" | "stateOf"
>;

/** Which rule of the import filed a link at its level, as the link line says it. */
const AGE_SOURCE_TEXT: Record<GcAgeSource, string> = {
  you: "set by you",
  gamechanger: "from GameChanger's age field",
  name: "from its name",
  list: "from its league or organization on your list",
  opponents: "from its opponents' names",
  fixtures: "from the clubs its games were against",
  tentative: "from the teams it has played",
};

/**
 * Where a link's level came from, and what GameChanger's own age field says. Only for a link
 * pulled since the source was recorded (`GcTeamLink.ageFrom`): before that there is nothing to
 * say, and an absent field would read as GameChanger giving none when it was only never kept.
 */
const ageSourceLine = (link: GcTeamLink): string => {
  if (link.ageFrom === undefined) return "";
  const field = link.ageLabel ? `"${link.ageLabel}"` : "";
  if (link.ageFrom === "gamechanger") {
    return `, ${AGE_SOURCE_TEXT.gamechanger}${field ? ` (${field})` : ""}`;
  }
  // Set on the panel, over a link that may be older than the field was kept: say it only if known.
  if (link.ageFrom === "you") {
    return `, ${AGE_SOURCE_TEXT.you}${field ? `; GameChanger's age field says ${field}` : ""}`;
  }
  const said = field ? `GameChanger's age field says ${field}` : "GameChanger gives no age";
  return `, ${AGE_SOURCE_TEXT[link.ageFrom]}; ${said}`;
};

/** A team the picker can offer, with a line about why it is near the top when there is one. */
export type MergeCandidate = ScoutTeam & { clubHint?: string };

const scoreLine = (game: ScoutGame, own: string, nameOf: (id: string) => string) => {
  const isA = game.teamAId === own;
  const opponent = nameOf(isA ? game.teamBId : game.teamAId);
  const seen = isScoutGamePlayed(game) ? scoreSeenBy(game, own) : undefined;
  if (!seen) return { opponent, result: null as null | string, detail: "Scheduled" };
  // This club's own schedule's score, where the two clubs' schedules disagree.
  const { own: ownScore, opponent: oppScore } = seen;
  const result = ownScore > oppScore ? "W" : ownScore < oppScore ? "L" : "T";
  return { opponent, result, detail: `${ownScore}–${oppScore}` };
};

/**
 * Everything logged for one team: its games here, and how many it has elsewhere.
 *
 * Also where a name gets corrected. Renaming onto a name that already exists merges the two, which
 * is the point — a schedule that said "TBD", or a club typed two ways, leaves games stranded on a
 * team that should never have existed, and this is how they reach the right one.
 */
export function TeamDetailPanel({
  team,
  allGames,
  ageGroupId,
  ageGroupName,
  ageGroups,
  segment,
  teamNameById,
  leagueLink,
  onRename,
  onSetState,
  onUnlinkGc,
  onMergeInto,
  age,
  onSetAge,
  onClearAge,
  notThisTeam,
  mergeCandidates,
  onClose,
  readOnly = false,
  gameNotes,
  ratingRowOf,
  watch,
  mine,
  standing,
}: TeamDetailPanelProps) {
  // The game whose What if is open.
  const [whatIf, setWhatIf] = useState<string | null>(null);
  const ownRow = ratingRowOf?.(team.id);
  const [draftName, setDraftName] = useState(team.name);
  // The state box holds what is being typed: one letter is a state on its way, not a state to
  // save, and saved as it was typed the club's state was cleared at the first letter and the box
  // emptied under the cursor, so no state could be typed at all. It follows the stored state
  // whenever that changes, from here or elsewhere.
  const [draftState, setDraftState] = useState(team.state ?? "");
  const stateFor = `${team.id}:${team.state ?? ""}`;
  const [stateSeen, setStateSeen] = useState(stateFor);
  if (stateSeen !== stateFor) {
    setStateSeen(stateFor);
    setDraftState(team.state ?? "");
  }
  const [mergeTarget, setMergeTarget] = useState("");
  const [draftAge, setDraftAge] = useState(age?.level ?? MIN_AGE_LEVEL);
  // The panel is keyed by club alone, so it stays open across a switch to another year's page, or
  // a level set or handed back; the choice starts again from the level shown, rather than setting
  // a level read off another year.
  const draftFor = `${ageGroupId}:${age?.level ?? ""}`;
  const [draftSeen, setDraftSeen] = useState(draftFor);
  if (draftSeen !== draftFor) {
    setDraftSeen(draftFor);
    setDraftAge(age?.level ?? MIN_AGE_LEVEL);
  }
  const ageId = useId();
  /*
   * The tools that change the club's data, folded away until asked for: the sheet opened on them,
   * a whole phone screen of Rename, Unlink, Set age, Fold into it and State above the club's games,
   * where a stray tap could rename, unlink or fold a club somebody only came to read about. The
   * drafts are the panel's, so folding the tools away and back keeps what was typed.
   */
  const [fixing, setFixing] = useState(false);
  const fixId = useId();
  const comingId = useId();
  const resultsId = useId();

  /**
   * What the merge picker offers. The state rides along as the detail line, because a pool pulled
   * from GameChanger holds several clubs of the same name and the name alone cannot choose between
   * them; the picker sorts and filters them itself.
   */
  const detailOf = (parts: string[]) => {
    const detail = parts.filter(Boolean).join(" · ");
    return detail ? { detail } : {};
  };
  const mergeOptions = useMemo(
    () =>
      mergeCandidates.map((candidate, index) => {
        // Who coaches each: two teams run by the same people are one club (`gcStaff.ts`).
        const coaches = coachesOf(candidate);
        return {
          id: candidate.id,
          label: candidate.name,
          ...(coaches.length > 0 ? { coaches } : {}),
          ...(candidate.gcTeams?.length
            ? { gcIds: candidate.gcTeams.map((link) => link.teamId) }
            : {}),
          // The caller hands these club-first; the index keeps that order through the picker's own
          // alphabetical sort, which would otherwise bury the answer among thousands of names.
          ...(candidate.clubHint ? { priority: index } : {}),
          // The club hint when there is one, since it is the reason this name is near the top; the
          // state otherwise, which is what tells two clubs of the same name apart; and either way
          // the seasons it is set up in, since a fall team and a spring team of one name are the
          // pair most often folded together.
          ...detailOf([candidate.clubHint || candidate.state || "", seasonsOf(candidate)]),
        };
      }),
    [mergeCandidates]
  );

  const nameOf = (id: string) => teamNameById.get(id) ?? "Unknown";
  const everyGame = useMemo(() => gamesForTeam(team.id, allGames), [team.id, allGames]);

  /**
   * Scoped to the rating pool — every age group sharing this one's season year — rather than to
   * the page's own group, because that is what the ranking table rates. A 10U that spent the year
   * playing down is listed on the 10U page with every one of its games filed under 9U: scoped to
   * the group it would read 0-0 with nothing logged, directly contradicting the row above it.
   */
  const poolIds = useMemo(
    () => new Set(rankingPoolGroupIds(ageGroupId, ageGroups)),
    [ageGroupId, ageGroups]
  );
  const here = useMemo(
    () => everyGame.filter((game) => poolIds.has(game.ageGroupId)),
    [everyGame, poolIds]
  );
  const elsewhere = everyGame.length - here.length;
  /*
   * The games still to come, today's on, soonest first by day and start with the undated after
   * them, above the rest newest first: listed newest first throughout, the farthest-off game led
   * the list and tomorrow's 9:30 was eighth. The rest are the results, and a game gone by with no
   * score yet, in its place among them.
   *
   * Today is read on every render and the split follows it, as the views around the panel read
   * theirs: read inside the split, a sheet left open past midnight kept yesterday's until its games
   * changed.
   */
  const today = todayIsoDay();
  const { comingUp, results } = useMemo(() => {
    const ahead = (game: ScoutGame) =>
      !isScoutGamePlayed(game) && (!game.date || game.date >= today);
    return {
      comingUp: here
        .filter(ahead)
        .sort((a, b) => Number(!a.date) - Number(!b.date) || byGameTime(a, b)),
      results: here.filter((game) => !ahead(game)),
    };
  }, [here, today]);

  // The same record the ranking row shows, over the same half, counted by the same function, so
  // the two agree.
  const record = useMemo(
    () => teamRecordInPool(team.id, ageGroupId, allGames, ageGroups, segment),
    [team.id, ageGroupId, allGames, ageGroups, segment]
  );
  const { wins, losses, ties } = record;
  // Its last games against the margins its ratings expected, over the record's pool and half
  // (`formOf`): a card names the club's games of every year, and another year's could otherwise
  // take a place in the last five.
  const form = useMemo(() => {
    if (!ratingRowOf) return undefined;
    const year = ageGroupYear(ageGroups.find((group) => group.id === ageGroupId));
    return formOf(
      team.id,
      allGames.filter(
        (game) => poolIds.has(game.ageGroupId) && inSegment(game.date, year, segment)
      ),
      ratingRowOf
    );
  }, [ratingRowOf, ageGroups, ageGroupId, team.id, allGames, poolIds, segment]);
  const inWindow = useMemo(
    () =>
      new Set(here.filter((game) => countedInWindow(game, ageGroups, segment)).map((g) => g.id)),
    [here, ageGroups, segment]
  );
  // A game against its own name is said as that, not as one somebody set not to count.
  const againstItself = here.filter((game) => isScoutGamePlayed(game) && playsItself(game));
  const notCounted = here.filter(
    (game) => isScoutGamePlayed(game) && !countsTowardRating(game) && !playsItself(game)
  );
  /**
   * Why a game the tidy set not to count as a copy is not counted. A game against a TBD slot
   * (`markTbdGames`) names the game at that hour that counts in its place, which is the owner's
   * "paired with another team that played at that date and time", or says that nothing pairs it.
   */
  const copyTitle = (game: ScoutGame): string => {
    const opponentOf = (row: ScoutGame) =>
      nameOf(row.teamAId === team.id ? row.teamBId : row.teamAId);
    if (!namesTbd(opponentOf(game)))
      return "Another GameChanger team's copy of a game already counted, not counted again";
    const pair = here.find(
      (row) =>
        row.id !== game.id &&
        countsTowardRating(row) &&
        startsWithinTheHour(row.startTs, game.startTs) &&
        !namesTbd(opponentOf(row))
    );
    return pair
      ? `TBD on the schedule: the game against ${opponentOf(pair)} at that time counts in its place`
      : "TBD on the schedule, and no other team's game at that date and time pairs it: not counted";
  };

  /*
   * How many games one press of Not this team takes off, by the club on the game's other side:
   * every game it is offered beside against that club, since the command takes every one that
   * club's schedules filed here by the name. Said in the button's name, so a press that takes
   * three games is not heard as taking one.
   */
  const offeredAgainst = new Map<string, number>();
  if (notThisTeam && !readOnly) {
    everyGame.forEach((game) => {
      if (!notThisTeam.offered(game)) return;
      const other = game.teamAId === team.id ? game.teamBId : game.teamAId;
      offeredAgainst.set(other, (offeredAgainst.get(other) ?? 0) + 1);
    });
  }
  // Where focus goes once a press takes the button's own row away: the list's heading, in the
  // panel, rather than the page's body.
  const gamesHeading = useRef<HTMLHeadingElement>(null);
  /*
   * Only when a row on the list will carry a line; none at all leaves the panel exactly as it was.
   * Asked of the rows drawn, not of the lines handed in: those are worked out from the card as
   * published, and the list from the card with this device's pending edits over it, so a pending
   * Not this team can take every lined row off the list while its lines are still in hand, and a
   * line's game can sit outside the counted window. The line above the list and its key would then
   * explain two figures that appear nowhere.
   */
  const notes =
    gameNotes && here.some((game) => inWindow.has(game.id) && gameNotes.byGame.has(game.id))
      ? gameNotes
      : undefined;

  const trimmed = draftName.trim();
  const renamed = trimmed.length > 0 && trimmed !== team.name;
  const headingId = useId();

  /*
   * The clubs the name typed could mean, once the rename has answered with them, and the one
   * picked. For the name they were answered for: typed on, the question is about another name and
   * goes. The first of them is focused as they appear, since they are drawn under a button the
   * person has just pressed and nothing else says the press was heard.
   */
  const [asked, setAsked] = useState<{ name: string; choices: readonly RenameChoice[] } | null>(
    null
  );
  const [intoPick, setIntoPick] = useState("");
  const whichId = useId();
  const whichRef = useRef<HTMLFieldSetElement>(null);
  const asking = asked && asked.name === trimmed ? asked.choices : null;
  useEffect(() => {
    if (asked) whichRef.current?.querySelector("input")?.focus();
  }, [asked]);
  const rename = async () => {
    const choices = await onRename(trimmed);
    if (!choices || choices.length === 0) return;
    setIntoPick("");
    setAsked({ name: trimmed, choices });
  };

  const wouldMerge =
    renamed &&
    [...teamNameById.entries()].some(
      ([id, name]) => id !== team.id && teamNameKey(name) === teamNameKey(trimmed)
    );

  /** One game's line in either list: its result or that it is to come, when, and its buttons. */
  const gameRow = (game: ScoutGame) => {
    const line = scoreLine(game, team.id, nameOf);
    // A counted W, L or T row alone, the rows the record above and the board's row are
    // counted over: the window holds only games that count (`countsTowardRating`, so
    // played, not set aside and not against the club's own name) in the half on screen.
    const clauses = notes && inWindow.has(game.id) ? notes.byGame.get(game.id) : undefined;
    const opponentRow = ratingRowOf?.(game.teamAId === team.id ? game.teamBId : game.teamAId);
    return (
      <li key={game.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
        <span className="flex items-center gap-2">
          {game.excluded ? (
            <span className={pill("amber")} title="Kept, but not counted">
              —
            </span>
          ) : line.result && playsItself(game) ? (
            <span className={pill("neutral")} title="Against its own name, not counted">
              {line.result}
            </span>
          ) : line.result && game.countedElsewhere ? (
            <span className={pill("neutral")} title={copyTitle(game)}>
              {line.result}
            </span>
          ) : line.result && !inWindow.has(game.id) ? (
            // Played, and kept, but outside the window the record above is counted over —
            // shown rather than dropped, so a list longer than the record is explained.
            <span
              className={pill("neutral")}
              title={segment ? "Outside this half of the season" : "Outside this season year"}
            >
              {line.result}
            </span>
          ) : line.result ? (
            <span
              className={pill(
                line.result === "W" ? "emerald" : line.result === "L" ? "red" : "neutral"
              )}
            >
              {line.result}
            </span>
          ) : (
            <span className={pill("blue")}>Sched</span>
          )}
          <span className="font-bold text-slate-950 dark:text-white">{line.opponent}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2 text-slate-500 dark:text-slate-400">
          <span>
            {line.detail}
            {game.date ? ` · ${dayAndTime(formatIsoDayShort(game.date), game.startTs)}` : ""}
            {game.event ? ` · ${game.event}` : ""}
          </span>
          {notThisTeam && !readOnly && notThisTeam.offered(game) && (
            <button
              type="button"
              onClick={() => {
                notThisTeam.onRefuse(game);
                gamesHeading.current?.focus();
              }}
              aria-label={notThisTeamLabel(
                team.name,
                line.opponent,
                game.date,
                offeredAgainst.get(game.teamAId === team.id ? game.teamBId : game.teamAId) ?? 1
              )}
              title={`${line.opponent}'s schedule named its opponent, and the name was matched to ${team.name}; nothing of ${team.name}'s own lists this game. Take it off ${team.name}, with every other game ${line.opponent} filed here by the name.`}
              className="inline-flex min-h-11 min-w-11 items-center rounded px-1.5 text-xs font-bold text-red-600 hover:underline sm:min-h-6 sm:min-w-0 dark:text-red-400"
            >
              Not this team
            </button>
          )}
          {ownRow && opponentRow && (
            <WhatIfButton
              open={whatIf === game.id}
              onToggle={() => setWhatIf((open) => (open === game.id ? null : game.id))}
              label={`${team.name} and ${line.opponent}`}
            />
          )}
        </span>
        {whatIf === game.id && ownRow && opponentRow && (
          <div className="basis-full">
            <WhatIf a={ownRow} b={opponentRow} />
          </div>
        )}
        {clauses && (
          // Each clause moves to the next line whole where it does not fit beside the one
          // before, and wraps inside only where it is wider than the line itself. Kept on
          // one line regardless (`whitespace-nowrap`), the longest clauses ran 423 px past
          // the panel at 320 px wide, measured in Chromium. The dot after a clause is in
          // its box, behind a non-breaking space, so no line opens on a dot or holds one
          // alone.
          <p className={`basis-full ${textRole.meta} tabular-nums`}>
            {clauses.map((clause, at) => (
              <Fragment key={at}>
                {at > 0 && " "}
                <span className="inline-block">
                  {at < clauses.length - 1 ? `${clause}\u00a0·` : clause}
                </span>
              </Fragment>
            ))}
          </p>
        )}
      </li>
    );
  };

  // Each a full 44 px a side: as text links they were 33 by 16 px, beside each other.
  const closeButton = (
    <button
      type="button"
      onClick={onClose}
      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-3 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 ${focusRing}`}
    >
      Close
    </button>
  );
  // The tools are the owner's to fix the club's data with; where nothing can be changed here, what
  // the fold holds is only to read, and it is named for that.
  const folded = !readOnly || (team.gcTeams?.length ?? 0) > 0 || age !== undefined;
  return (
    // A region rather than a plain box: this opens in answer to a click somewhere else on the
    // page, and naming it after the team is what tells a screen-reader user which team arrived.
    <section id={TEAM_PANEL_ID} aria-labelledby={headingId} className={`${card} p-5`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2
            id={headingId}
            className="text-lg font-black wrap-break-word text-slate-950 dark:text-white"
          >
            {team.name}
          </h2>
          {(team.city || team.state || seasonsOf(team)) && (
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {/* The GameChanger seasons it is set up in, so a fall team and a spring team of one
                  name are told apart before one is folded into the other. */}
              {[[team.city, team.state].filter(Boolean).join(", "), seasonsOf(team)]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </div>
        <span className="flex shrink-0 items-center gap-1">
          {mine && (
            <button
              type="button"
              onClick={() => mine.onToggle(team.name)}
              aria-pressed={mine.on}
              title="Mark as my team"
              className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-3 text-sm font-bold text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40 ${focusRing}`}
            >
              {/* The table's own words for it, so the two buttons read as the one thing they are. */}
              {mine.on ? "★ My team" : "☆ Mark mine"}
            </button>
          )}
          {watch && (
            <button
              type="button"
              onClick={() => watch.onToggle(team.name, team)}
              aria-pressed={watch.on}
              disabled={!watch.on && watch.full}
              title={
                !watch.on && watch.full
                  ? "Five clubs are watched on this page already. Stop watching one first."
                  : undefined
              }
              className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-3 text-sm font-bold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:text-slate-500 dark:text-blue-300 dark:hover:bg-blue-950/40 ${focusRing}`}
            >
              {watch.on ? "Watching" : "Watch"}
            </button>
          )}
          {closeButton}
        </span>
      </div>
      {/*
        The club first, as the board on screen places it: its place on the page's board and in its
        state, and its rating, the reader having come to ask how good it is. The sheet said neither,
        so the #1 club's sheet did not say #1. A club the board does not list has no place to say.
      */}
      {standing && (
        <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">
          <strong>
            #{standing.nationalRank.toLocaleString()} of {standing.nationalOf.toLocaleString()}
          </strong>{" "}
          nationally
          {standing.state && standing.stateRank !== undefined && standing.stateOf !== undefined && (
            <>
              {" · "}
              <strong>
                #{standing.stateRank.toLocaleString()} of {standing.stateOf.toLocaleString()}
              </strong>{" "}
              in {standing.state}
            </>
          )}
          {ownRow && (
            <>
              {" · rating "}
              <strong>{formatBoardRating(ownRow.rating)}</strong>
            </>
          )}
        </p>
      )}
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        {record.games === 0
          ? `No completed games in ${ageGroupName || "this age group"}${segment ? " this half" : ""} yet.`
          : `${wins}-${losses}${ties ? `-${ties}` : ""} in ${ageGroupName || "this age group"}, from ${record.games} game${record.games === 1 ? "" : "s"}.`}
        {record.crossAgeGames > 0
          ? ` ${record.crossAgeGames} of ${record.crossAgeGames === 1 ? "them was" : "them were"} against another age level.`
          : ""}
        {record.outsideWindow > 0
          ? ` ${record.outsideWindow} more played here ${record.outsideWindow === 1 ? "is" : "are"} outside ${segment ? "this half of the season" : "this season year"}, so ${record.outsideWindow === 1 ? "it is" : "they are"} not in that record.`
          : ""}
        {notCounted.length > 0
          ? ` ${notCounted.length} more played here ${notCounted.length === 1 ? "is" : "are"} set not to count.`
          : ""}
        {againstItself.length > 0
          ? ` ${againstItself.length} more ${againstItself.length === 1 ? "is" : "are"} against its own name — a scrimmage of its own squad, or a namesake it could not be told from — and not counted.`
          : ""}
        {elsewhere > 0
          ? ` ${elsewhere} more game${elsewhere === 1 ? "" : "s"} in another season, not counted here.`
          : ""}
      </p>
      {form && (
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
          <span className="font-semibold">Form, last {form.games.length}:</span>{" "}
          {form.games.map((one) => (one.tied ? "T" : one.won ? "W" : "L")).join(" ")} · beat the
          margin its ratings expected in {form.beat} of {form.games.length},{" "}
          {Math.abs(form.average).toFixed(1)} runs a game {form.average >= 0 ? "better" : "worse"}{" "}
          on average
        </p>
      )}

      {folded && (
        <div className="mt-3 border-y border-slate-100 py-1 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setFixing((open) => !open)}
            aria-expanded={fixing}
            aria-controls={fixing ? fixId : undefined}
            className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 text-left text-sm font-bold text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-900 ${focusRing}`}
          >
            {readOnly ? "This club's data" : "Fix this club's data"}
            <span aria-hidden="true">{fixing ? "▴" : "▾"}</span>
          </button>
          {fixing && (
            <div id={fixId} className="px-2 pb-3">
              {!readOnly && (
                <div className="mt-4">
                  <label
                    className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
                    htmlFor="scout-team-rename"
                  >
                    Team name
                  </label>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <input
                      id="scout-team-rename"
                      type="text"
                      value={draftName}
                      disabled={leagueLink === "name"}
                      onChange={(event) => setDraftName(event.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm disabled:opacity-60 dark:border-slate-800 dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      disabled={leagueLink === "name" || !renamed}
                      onClick={() => void rename()}
                      className={button.ghost}
                    >
                      {wouldMerge ? "Merge" : "Rename"}
                    </button>
                  </div>
                  {asking && (
                    <fieldset
                      ref={whichRef}
                      className="mt-2 rounded-lg border border-amber-300 px-3 pb-3 dark:border-amber-700"
                    >
                      <legend className="px-1 text-xs font-semibold text-amber-700 dark:text-amber-500">
                        Which {asking[0]?.name ?? trimmed}?
                      </legend>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {asking.length} clubs are called that, and the name alone does not say which
                        this team is. Pick one, and every game here moves to it.
                      </p>
                      <ul className="mt-1">
                        {asking.map((choice) => (
                          <li key={choice.id}>
                            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                              <input
                                type="radio"
                                name={whichId}
                                value={choice.id}
                                checked={intoPick === choice.id}
                                onChange={() => setIntoPick(choice.id)}
                              />
                              <span>
                                <span className="font-semibold text-slate-950 dark:text-white">
                                  {choice.name}
                                </span>
                                {choice.detail && (
                                  <span className="text-slate-500 dark:text-slate-400">
                                    {" "}
                                    · {choice.detail}
                                  </span>
                                )}
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                      <button
                        type="button"
                        disabled={!intoPick}
                        onClick={() => void onRename(trimmed, intoPick)}
                        className={`mt-1 ${button.ghost}`}
                      >
                        Merge into it
                      </button>
                    </fieldset>
                  )}
                  {leagueLink === "name" ? (
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      This team comes from a League Standings season, so its name is set there.
                    </p>
                  ) : wouldMerge ? (
                    <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-500">
                      A team is already called that. Saving moves every game from this one over to
                      it and removes this one — which is how a placeholder gets routed to the real
                      team.
                      {leagueLink === "pick" &&
                        " League Standings' pick of this club is left pointing at nothing, so pick the club again in Settings."}
                    </p>
                  ) : leagueLink === "pick" ? (
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      A League Standings team is linked to this club by your pick in Settings, which
                      a new name here keeps.
                    </p>
                  ) : team.placeholder ? (
                    <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-500">
                      This is a placeholder, not a team — the schedule said so rather than naming a
                      club. The game is kept and counts for whoever played it, and this slot is not
                      ranked. Type the club&apos;s real name here once you know it and the game
                      moves to them; if that club is already here, saving merges the two.
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Any age level in the name is dropped, so &ldquo;Aces 10U&rdquo; is stored as
                      &ldquo;Aces&rdquo;.
                    </p>
                  )}
                </div>
              )}

              {(team.gcTeams?.length ?? 0) > 0 && (
                <div className="mt-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Known on GameChanger as
                  </p>
                  <ul className="mt-1 space-y-1">
                    {team.gcTeams?.map((link) => (
                      <li key={link.teamId} className="flex flex-wrap items-center gap-2 text-sm">
                        <a
                          href={`https://web.gc.com/teams/${link.teamId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="font-bold text-blue-600 hover:underline dark:text-blue-400"
                        >
                          {link.name}
                        </a>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {gcSeasonLabel(link) || "season unknown"}
                          {/* Where the app filed it, which GameChanger's page need not have said. */}
                          {link.ageLevel === undefined
                            ? ""
                            : ` · filed at ${link.ageLevel}U${ageSourceLine(link)}`}
                          {link.staff?.length ? ` · ${link.staff.join(", ")}` : ""}
                        </span>
                        {(link.record || link.importedAt) && (
                          // GameChanger's own count beside the link, so checking it takes no trip there.
                          // Its own reasons differ from this page's often enough that it is a note, not a
                          // verdict on the record above.
                          <span
                            className="text-xs text-slate-500 dark:text-slate-400"
                            title="GameChanger's own season record for this team, as of the last pull"
                          >
                            {link.record
                              ? `GameChanger ${link.record.win}-${link.record.loss}${link.record.tie ? `-${link.record.tie}` : ""}`
                              : "No GameChanger record"}
                            {link.importedAt ? `, pulled ${agoLabel(link.importedAt)}` : ""}
                          </span>
                        )}
                        {rosterStanding(link.playerCount) === "short" && (
                          <span
                            className={pill("amber")}
                            title={describeRoster(link.playerCount) ?? ""}
                          >
                            {link.playerCount} players
                          </span>
                        )}
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => onUnlinkGc(link.teamId)}
                            className={`${tapArea} text-xs font-bold text-red-600 hover:underline dark:text-red-400`}
                          >
                            Unlink
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {!readOnly && (
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      GameChanger mints a new id every season, so a club pulled across two seasons
                      is known by two. Unlinking takes one off and leaves its games here — that id
                      can then be pulled onto a team of its own, which is how a wrong pairing is
                      taken apart.
                    </p>
                  )}
                </div>
              )}

              {age && readOnly && (
                <div className="mt-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Age
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {age.pinned
                      ? `Set to ${age.pinned.level}U by hand${
                          age.pinned.was !== undefined && age.pinned.was !== age.pinned.level
                            ? `; the app had filed it at ${age.pinned.was}U`
                            : ""
                        }.`
                      : age.level === undefined
                        ? "The app has no age for this club."
                        : `The app filed this club at ${age.level}U.`}
                  </p>
                </div>
              )}

              {age && onSetAge && !readOnly && (
                <div className="mt-4">
                  <label
                    className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
                    htmlFor={ageId}
                  >
                    Age
                  </label>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <select
                      id={ageId}
                      value={draftAge}
                      onChange={(event) => setDraftAge(Number(event.target.value))}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-800 dark:bg-slate-900"
                    >
                      {Array.from({ length: MAX_AGE_LEVEL - MIN_AGE_LEVEL + 1 }, (_, at) => {
                        const level = MIN_AGE_LEVEL + at;
                        return (
                          <option key={level} value={level}>
                            {level}U
                          </option>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      disabled={age.pinned?.level === draftAge}
                      onClick={() => onSetAge(draftAge)}
                      className={button.ghost}
                    >
                      Set age
                    </button>
                    {age.pinned && onClearAge && (
                      <button
                        type="button"
                        onClick={onClearAge}
                        className={`${tapArea} text-xs font-bold text-slate-600 hover:underline dark:text-slate-400`}
                      >
                        Let the app decide
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {age.pinned
                      ? `You set this club to ${age.pinned.level}U${
                          age.pinned.was !== undefined && age.pinned.was !== age.pinned.level
                            ? `; the app had filed it at ${age.pinned.was}U`
                            : ""
                        }. Later pulls keep it there, whatever GameChanger says.`
                      : `${
                          age.level === undefined
                            ? "The app has no age for this club."
                            : `The app filed this club at ${age.level}U.`
                        } If it plays at another age, set it here: its games move to that age's page and later pulls keep it there.`}
                  </p>
                </div>
              )}

              {mergeCandidates.length > 0 && !readOnly && (
                <div className="mt-4">
                  <label
                    className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
                    htmlFor="scout-team-merge"
                  >
                    Same team as
                  </label>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <TeamSearchSelect
                      id="scout-team-merge"
                      value={mergeTarget}
                      onChange={setMergeTarget}
                      options={mergeOptions}
                      placeholder="Type a team or coach name…"
                      className="w-full text-sm"
                    />
                    <button
                      type="button"
                      disabled={!mergeTarget}
                      onClick={() => {
                        if (!mergeTarget) return;
                        onMergeInto(mergeTarget);
                        setMergeTarget("");
                      }}
                      className={button.ghost}
                    >
                      Fold into it
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Moves every game from this team over to that one and removes this entry, keeping
                    both GameChanger ids. For a club that arrived twice — once pulled by id, once as
                    somebody else&apos;s opponent.
                  </p>
                </div>
              )}

              {!readOnly && (
                <div className="mt-4">
                  <label
                    className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
                    htmlFor="scout-team-state"
                  >
                    State
                  </label>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <input
                      id="scout-team-state"
                      type="text"
                      value={draftState}
                      maxLength={2}
                      placeholder="KY"
                      onChange={(event) => {
                        const typed = event.target.value.toUpperCase();
                        setDraftState(typed);
                        // Saved once it is a state, or nothing at all.
                        // A state the store would not keep goes back to the one it holds.
                        if ((typed.trim() === "" || normalizeState(typed)) && !onSetState(typed))
                          setDraftState(team.state ?? "");
                      }}
                      className="w-20 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm uppercase dark:border-slate-800 dark:bg-slate-900"
                    />
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Optional. Two letters, and only used to filter the rankings — it never changes
                      a rating.
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <h3
        ref={gamesHeading}
        tabIndex={-1}
        className="mt-5 text-xs font-black uppercase tracking-wide text-slate-500 dark:text-slate-400"
      >
        Games in {ageGroupName || "this age group"}
      </h3>
      {here.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Nothing logged here yet.</p>
      ) : (
        <>
          {comingUp.length > 0 && (
            <>
              <h4 id={comingId} className={`mt-2 ${textRole.overline}`}>
                Coming up
              </h4>
              <ul
                aria-labelledby={comingId}
                className="divide-y divide-slate-100 dark:divide-slate-800"
              >
                {comingUp.map(gameRow)}
              </ul>
            </>
          )}
          {results.length > 0 && (
            <>
              <h4 id={resultsId} className={`mt-3 ${textRole.overline}`}>
                Results
              </h4>
              {notes && (
                <p className={`mt-1 ${textRole.meta}`}>
                  {notes.headline} {notes.key}
                </p>
              )}
              <ul
                aria-labelledby={resultsId}
                className="divide-y divide-slate-100 dark:divide-slate-800"
              >
                {results.map(gameRow)}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
