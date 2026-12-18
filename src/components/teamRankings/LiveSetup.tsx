import { useCallback, useMemo } from "react";
import type { Confirmation } from "../../hooks/useConfirmation";
import type { LiveEdits, ShowToast } from "../../hooks/useLiveEdits";
import type { LiveSources } from "../../hooks/useLiveBoard";
import { useOwnerOnly } from "../../hooks/useOwnerOnly";
import type { MemberRole } from "../../lib/cloud/members";
import { readLastClosedLevel } from "../../lib/live/closedLevelRecord";
import type { PoolCommand } from "../../lib/live/commands";
import { overlayGroups, seasonAssignedSaid } from "../../lib/live/groupsOverlay";
import type { SeasonMeta } from "../../lib/storage";
import type {
  AgeGroup,
  AgeGroupSeason,
  ScoutGame,
  ScoutTeam,
  SeasonSegment,
} from "../../lib/teamRankings";
import {
  ageGroupYear,
  createAgeGroupId,
  formatAgeGroupName,
  seasonYearOptions,
} from "../../lib/teamRankings/seasons";
import { card } from "../../styles/tokens";

const NO_TEAMS: ScoutTeam[] = [];
const NO_GAMES: ScoutGame[] = [];
const NO_GROUPS: AgeGroup[] = [];

/** Said when the server has no such page to check. */
export const PAGE_NOT_ON_COPY = "That age group is not on the cloud's copy any more.";
/** Under the model check's button when the server's answer did not come. */
export const CHECK_UNANSWERED = "No answer came back, for the reason just shown.";
/** In place of the league seasons and age groups cards while the cloud's pages cannot be read. */
export const SETUP_PAGES_UNREAD =
  "The cloud's age groups can't be read right now, so league seasons can't be put on them here. They come back once the boards are published again, usually within minutes of an update.";
import { DiagnosticsCard } from "./DiagnosticsCard";
import { LeagueSeasonsCard } from "./LeagueSeasonsCard";
import { LiveAgelessCard } from "./LiveAgelessCard";
import { LiveArchiveCard } from "./LiveArchiveCard";
import { LiveBackupCard } from "./LiveBackupCard";
import { LivePoolHealthCard } from "./LivePoolHealthCard";
import { LiveStartAgainCard } from "./LiveStartAgainCard";
import { ModelCheckCard } from "./ModelCheckCard";
import { AddPageCard, AgeGroupsCard, SetupIntroCard } from "./SetupCards";

/**
 * Setup on the live page (1.5), card for card as the device's Setup draws it, from the cloud's
 * pool: the league seasons put on its pages, or taken off, as edits sent to the edit function; the
 * pages that hold anything; the teams waiting on an age and Pool health from the server's lists;
 * the model check of the page open, worked out on the server (`model.check`); and this browser's
 * own diagnostics. The pages are the cloud's (`groups`, the ones its last publish carries) with
 * the edits made here drawn over them until a publish carries those too, so a season put on a page
 * shows there at once. A year archived or deleted, and Team Rankings started again, are the
 * server's, the copy's owner's alone (1.6), and drawn off for a member, saying so (`role`). A
 * backup of Team Rankings is the cloud copy's, read off it when it is asked for
 * (`LiveBackupCard`), so it needs no pool on this device either.
 */
export default function LiveSetup({
  edits,
  confirm,
  today,
  boardDay,
  pageId,
  groupName,
  groups,
  seasons,
  onOpenTeam,
  copy,
  reader,
  showToast,
  pagesKnown = true,
  role,
}: {
  edits: LiveEdits;
  confirm: Confirmation["request"];
  today: string;
  /** The members' day the boards on screen were published for, where a meta says it. */
  boardDay?: string;
  /** The page open on the board, which the model check is of. */
  pageId: string;
  groupName: string;
  /** The cloud's pages as its last publish carries them. */
  groups: readonly AgeGroup[];
  /** League Standings' seasons, which the league seasons card asks about. */
  seasons: SeasonMeta[];
  /**
   * Opens a club's panel, in the squad year its row is of where it says one, and on the page whose
   * board names it where the row knows that.
   */
  onOpenTeam: (teamId: string, year?: number, pageId?: string, segment?: SeasonSegment) => void;
  /** The cloud's copy as this member may read it, which a backup is made of. */
  copy: LiveSources["copy"];
  /**
   * The member's reader of `live/`, which the model check reads the last weekly re-measure of
   * where a rating starts off (`readLastClosedLevel`); none, and the card says nothing of it.
   */
  reader?: LiveSources["reader"];
  showToast: ShowToast;
  /**
   * Whether the page holds a meta this build can draw, which is where the cloud's pages come from.
   * Without one (published by an older version, unreadable, or none) the pages to hand are this
   * device's, which it no longer keeps in step (1.6e), and a season put on one would be put on a
   * page the cloud may not have: the two page cards give way to a line saying so. Edits that name
   * no page stay on (3.0).
   */
  pagesKnown?: boolean;
  /**
   * The signed-in account's own place on the copy's list (`cloudRole`): a member's draws the
   * owner's cards off, saying so. None, and they are drawn on, the server refusing a member as
   * before.
   */
  role?: () => Promise<MemberRole | null>;
}) {
  const { pending, edit, ask, say } = edits;
  // Read once edits are on, as the cards ask theirs: before, the account may not be signed in yet.
  const ownerOnly = useOwnerOnly(role, edits.locked === null);
  const shown = useMemo(
    () =>
      overlayGroups(
        groups,
        pending.map(({ command }) => command)
      ),
    [groups, pending]
  );
  const yearOptions = useMemo(() => seasonYearOptions(shown), [shown]);

  /*
   * Unlike the device's card, the page is not opened on the season's page afterwards: a page the
   * edit makes is not among the board's tabs until this device's copy has it, and Setup is where
   * the person asked from.
   */
  const assign = (seasonId: string, season: AgeGroupSeason | null) => {
    const command: Extract<PoolCommand, { kind: "season.assign" }> = {
      kind: "season.assign",
      seasonId,
      season,
      pageId: createAgeGroupId(),
    };
    void edit(command, { done: seasonAssignedSaid(shown, command) });
  };

  /*
   * A page made by hand (`page.add`). It is drawn on the cards here at once, over the published
   * pages, and is among the board's tabs once a publish carries it, which is where its games are
   * typed: said so, since nothing else on the page changes meanwhile.
   */
  const addPage = (season: AgeGroupSeason) =>
    void edit(
      { kind: "page.add", season, pageId: createAgeGroupId() },
      {
        done: `${formatAgeGroupName(season.ageLevel, season.year)} created. It joins the age tabs when the boards next update; add its games on the Games tab then.`,
      }
    );

  /*
   * The whole check in one question: twelve fits of the page's year, 15.1 s on 12U of 29
   * September (`npm run live:bench`), and the starting level's re-measure, four more fits and a
   * solve after each, 20 s more in Node on the owner's backup of 11 October (not timed on the
   * server), on the server's pool with the copy's League Standings seasons in it, as the boards
   * were fitted. Nothing else is edited on the server meanwhile, as with a what-if.
   */
  const lastWeekly = useCallback(
    () => (reader ? readLastClosedLevel(reader) : Promise.resolve(null)),
    [reader]
  );

  const checkModel = async () => {
    const asked = await ask({ kind: "model.check", page: pageId });
    if (!asked) return null;
    if (!asked.answer) say(PAGE_NOT_ON_COPY);
    return asked.answer;
  };

  return (
    <>
      <SetupIntroCard />
      {pagesKnown ? (
        <>
          <LeagueSeasonsCard
            seasons={seasons}
            ageGroups={shown}
            yearOptions={yearOptions}
            onAssign={assign}
          />
          <AgeGroupsCard ageGroups={shown} seasons={seasons} />
          <AddPageCard ageGroups={shown} yearOptions={yearOptions} onAdd={addPage} />
        </>
      ) : (
        <div className={`${card} p-5`} role="status">
          <p className="text-sm text-slate-600 dark:text-slate-300">{SETUP_PAGES_UNREAD}</p>
        </div>
      )}
      <LiveAgelessCard edits={edits} confirm={confirm} today={today} />
      <LivePoolHealthCard
        edits={edits}
        confirm={confirm}
        today={today}
        {...(boardDay ? { boardDay } : {})}
        onOpenTeam={onOpenTeam}
      />
      {/* The pool is the server's, so the card is given none of its own to check on the page. */}
      <ModelCheckCard
        ageGroupId={pageId}
        groupName={groupName}
        teams={NO_TEAMS}
        games={NO_GAMES}
        ageGroups={NO_GROUPS}
        check={checkModel}
        unanswered={CHECK_UNANSWERED}
        lastWeekly={lastWeekly}
      />
      <LiveArchiveCard
        edits={edits}
        confirm={confirm}
        currentYear={ageGroupYear(shown.find((group) => group.id === pageId))}
        ownerOnly={ownerOnly}
      />
      <DiagnosticsCard />
      <LiveBackupCard copy={copy} showToast={showToast} />
      <LiveStartAgainCard edits={edits} confirm={confirm} ownerOnly={ownerOnly} />
    </>
  );
}
