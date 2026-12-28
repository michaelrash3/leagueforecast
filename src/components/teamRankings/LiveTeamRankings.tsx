import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { readClubCard, useClubCard } from "../../hooks/useClubCard";
import {
  browserLiveSources,
  useLiveBoard,
  type LiveSources,
  type LiveViewSource,
} from "../../hooks/useLiveBoard";
import type { Confirmation } from "../../hooks/useConfirmation";
import { useLiveEdits, type ShowToast } from "../../hooks/useLiveEdits";
import { useLiveSearch } from "../../hooks/useLiveSearch";
import { useOpeningReleased, usePoolFilled } from "../../hooks/useOpeningHold";
import { useRankingsPages } from "../../hooks/useRankingsPages";
import { useStateTop } from "../../hooks/useStateTop";
import {
  cloudRole,
  copyReader,
  liveReader,
  poolOnScreen,
  poolWantsCloud,
  preparePool,
  type CloudStatus,
} from "../../lib/cloud/cloudSession";
import { loadCloudState } from "../../lib/cloud/cloudState";
import { todayIsoDay } from "../../lib/date";
import { BROUGHT_BACK, whereIsGcId } from "../../lib/gcIdWhereabouts";
import { forgetLiveBoard, holdLiveBoard, type RankingsHandover } from "../../lib/live/liveBoard";
import { editLock, myTeamShown, startedAgainNotice } from "../../lib/live/liveEdits";
import { readBoardsWait } from "../../lib/live/boardsWait";
import { liveLabel } from "../../lib/live/liveLabel";
import { afterOpening, releaseOpening } from "../../lib/live/openingHold";
import type { RankingsSection as SectionName } from "../../lib/rankingsRoute";
import { poolFilled } from "../../lib/poolFill";
import { poolGamesOfCard, teamsOfCard } from "../../lib/live/scoutingFromCards";
import { boardKey, lastWeekOf, withMine } from "../../lib/live/views/boardShape";
import { clubRankPage, leagueClubRanksFrom, writeLeagueClubRanks } from "../../lib/leagueClubRanks";
import { scoutAsked, scoutTaken } from "../../lib/scoutRequest";
import { myTeamGlance } from "../../lib/myTeamGlance";
import { movementOf } from "../../lib/rankMovement";
import { weekMovers } from "../../lib/thisWeek";
import { teamWeek } from "../../lib/theWeekly";
import { recordVsExpected, withSeason } from "../../lib/clubForm";
import {
  buildUpcomingSchedule,
  inSegment,
  rankingPoolGroupIds,
  type ScoutRankingRow,
  type SeasonSegment,
} from "../../lib/teamRankings";
import { ageGroupLevel, ageGroupYear, segmentLabel } from "../../lib/teamRankings/seasons";
import {
  clubsOfBoard,
  placesOf,
  unknownStateCountOf,
  unrankedLevelNoteFor,
} from "../../lib/teamRankings/boardDisplay";
import { filterRankingsByState, statesInUse } from "../../lib/teamRankings/rosterNames";
import { coerceAgeGroups, loadAgeGroups } from "../../lib/teamRankingsStorage";
import type { SeasonMeta } from "../../lib/storage";
import { button, card } from "../../styles/tokens";
import { CloudPoolGate } from "../CloudPoolGate";
import { warmTeamSearch, type GcIdOffer } from "../TeamSearchSelect";
import { leftClubSheet, markClubSheet } from "../../lib/clubSheetHistory";
import { ClubSheet } from "./ClubSheet";
import { useWatchList } from "../../lib/watchList";
import { withGcIds } from "../../lib/myTeamLook";
import { clubLookupOf } from "../../lib/teamRankings/leagueBridge";
import { keptGcIds } from "../../lib/teamRankings/rememberedClub";
import { RankingsHeader } from "./RankingsHeader";
import { NATIONAL_TOP, RankingsSection, STATE_TOP } from "./RankingsSection";
import { SECTION_PANEL_ID, sectionTabId } from "./SectionNav";
import { TEAM_PANEL_ID } from "../teamPanelId";
import type { MergeCandidate } from "../TeamDetailPanel";

/** A club's panel from its card, loaded with the pool's codec only when a club is opened. */

/** No cloud to send a pull to: a page given sources that do not say how. */
const noPulls = (): null => null;
const LiveClubPanel = lazy(() => import("./LiveClubPanel"));
/** The Games tab from its page's list, loaded with the tab's code only when the tab is opened. */
const LiveGames = lazy(() => import("./LiveGames"));
/** The Scouting tab from the board and club cards, loaded only when the tab is opened. */
const LiveScouting = lazy(() => import("./LiveScouting"));
/** Setup, with Pool health from the server's pool, loaded only when the tab is opened. */
const LiveSetup = lazy(() => import("./LiveSetup"));
/** The Archive tab from the cloud's copy, loaded only when the tab is opened. */
const LiveArchive = lazy(() => import("./LiveArchive"));
/** The Import tab, the copy's refresh through the server, loaded only when the tab is opened. */
const LiveImport = lazy(() => import("./LiveImport"));
/** The time now, as an ISO string, where no source gives one. */
const nowIso = () => new Date().toISOString();

const NO_OPTIONS: [] = [];
const NO_IDS: string[] = [];
const NONE_BACK: ReadonlySet<string> = new Set();

/**
 * What the page says where it has nothing it can draw, in place of going to this device's copy,
 * which a member's device no longer holds (1.6e): why the cloud gave no meta to draw by (`LiveMiss`),
 * why a page's board could not be drawn, and an empty cloud.
 */
export const LIVE_NOTICES = {
  none: "Nothing has been published to the cloud yet. The boards appear after the next refresh.",
  older:
    "The cloud's boards were published by an older version of the app. They appear again after the next refresh.",
  newer:
    "The cloud's boards were published by a newer version of the app. Reload the page to update it.",
  unreadable:
    "The cloud's boards could not be read. They are read again when the cloud next publishes.",
  missing:
    "This page's board has not been published yet. It appears here once the cloud has built it.",
  damaged:
    "This page's board could not be read from the cloud. It is read again when the cloud next publishes.",
  offline:
    "You're offline, and this page has not been read on this device yet. It appears once you're back online.",
  noPages:
    "Team Rankings has no age groups yet. They come with the first pull, or in Setup put a League Standings season on a page or make a page by hand.",
} as const;

/** What a list or card the page could not read is said as, with a button to read it again. */
export const LIVE_UNREAD = {
  games: "The cloud's games for this page could not be read just now.",
  scouting: "The cloud's report could not be read just now.",
  archive: "The cloud's finished seasons could not be read just now.",
  club: "This club could not be read from the cloud just now.",
} as const;
const NOWHERE: RankingsHandover = {};

/** Find a team's box (`RankingsSection`). */
const SEARCH_BOX_ID = "scout-team-search";

/**
 * Team Rankings opened on the cloud's published board (`LiveBoard`), for a member who turned it
 * on in the Cloud panel: the board the server built, drawn as the page draws it, with Team
 * Rankings' own code loading behind it.
 *
 * It is the page (1.6e), since a member's device is to hold no pool for it to go to: its edits go
 * through the edit function (`useLiveEdits`), and what it cannot draw it says, and stays. It hands
 * over to Team Rankings on this device's copy (`renderPage`) only where that is the right page or
 * the only one: an account the rules refuse, or a browser with no member signed in to read as and
 * no board kept to show, which is the visitor's own app; and what it cannot do yet, the rest of
 * Setup and a pasted list pulled. Only then is this device's copy of the pool brought in, and once
 * handed over it stays handed over.
 *
 * Handed over while the pool is still coming in, the board stays on screen (or, with none to draw,
 * a card saying the page opens on this device's copy), with a strip saying how far the pool has
 * got, and works as before; Team Rankings opens once the pool is in (or the strip's button is
 * pressed), and this device's own store has been read in (`poolFill.ts`), where the board then
 * is, so nothing done meanwhile is lost (the club
 * open, the search, Scouting's clubs, the state boards). Then the board is gone: its route, its
 * listener and its effects end with it, and Team Rankings alone has the page. The rows it showed
 * are held for Team Rankings to open on (`liveBoard.ts`) until its own fit replaces them, and let
 * go when the page closes.
 */
export function LiveTeamRankings({
  status,
  renderPage,
  preloadPage,
  sources,
  seasons,
  showToast,
  confirm,
}: {
  status: CloudStatus;
  /** Team Rankings on this device's own copy, opened where the board left off. */
  renderPage: (handover: RankingsHandover) => ReactNode;
  /**
   * Loads Team Rankings' code, so it is there by the time the board hands over; given a section,
   * that section's own code too, which the page fetches only as the section is first drawn.
   */
  preloadPage: (section?: SectionName) => Promise<unknown>;
  sources?: LiveSources;
  /** League Standings' seasons, which Setup asks which page each plays on. */
  seasons: SeasonMeta[];
  /** The page's toast and confirmation, which the edits say themselves through. */
  showToast: ShowToast;
  confirm: Confirmation["request"];
}) {
  const [handedOver, setHandedOver] = useState(false);
  // Where the board is, kept up to date by it, and where Team Rankings opened, once it has.
  const [where, setWhere] = useState<RankingsHandover>(NOWHERE);
  const [opened, setOpened] = useState<RankingsHandover | null>(null);
  const [poolReady, setPoolReady] = useState(() => !poolWantsCloud());
  // This device's own store, read in after the page on a member's device (`poolFill.ts`): the
  // page it hands over to reads it, so it opens only once that is in.
  const filled = usePoolFilled();

  // The page's code comes in under the board, for what it still hands over, once the board is
  // drawn: before, it is the board's network and main thread it takes (`openingHold.ts`).
  useEffect(() => {
    let alive = true;
    void afterOpening()
      .then(() => (alive ? preloadPage() : undefined))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [preloadPage]);
  // The pool only once handed over: the board is read from the cloud, which needs none of it.
  useEffect(() => {
    if (!handedOver) return;
    let alive = true;
    void preparePool().finally(() => {
      if (alive) setPoolReady(true);
    });
    return () => {
      alive = false;
    };
  }, [handedOver]);
  // The rows held for Team Rankings are for the page this opened; nobody's once it closes.
  useEffect(() => () => forgetLiveBoard(), []);

  const handOver = useCallback(() => setHandedOver(true), []);
  const skip = useCallback(() => {
    poolOnScreen();
    setPoolReady(true);
  }, []);

  if (handedOver && poolReady && filled && opened === null) setOpened(where);
  if (opened) return <CloudPoolGate status={status}>{renderPage(opened)}</CloudPoolGate>;
  return (
    <LiveBoard
      status={status}
      {...(sources ? { sources } : {})}
      seasons={seasons}
      showToast={showToast}
      confirm={confirm}
      handedOver={handedOver}
      onHandOver={handOver}
      onWhere={setWhere}
      onSkip={skip}
      preloadPage={preloadPage}
    />
  );
}

/**
 * The cloud's board itself (`useLiveBoard`), with the page's own header, places, state boards and
 * badges, and the club panel, Find a team, Games and Scouting read from views a server publishes;
 * Setup through the edit function, and the Archive tab from the copy itself.
 * It says where it is (`onWhere`) and when it should hand over (`onHandOver`) to the page above it,
 * which decides when it goes.
 */
function LiveBoard({
  status,
  sources,
  seasons,
  showToast,
  confirm,
  handedOver,
  onHandOver,
  onWhere,
  onSkip,
  preloadPage,
}: {
  status: CloudStatus;
  sources?: LiveSources;
  seasons: SeasonMeta[];
  showToast: ShowToast;
  confirm: Confirmation["request"];
  handedOver: boolean;
  onHandOver: () => void;
  onWhere: (where: RankingsHandover) => void;
  onSkip: () => void;
  /** The page's code, and given a section, its own (`LiveTeamRankings`). */
  preloadPage: (section?: SectionName) => Promise<unknown>;
}) {
  const today = todayIsoDay();
  /*
   * The pages, from what the meta publishes (`LivePages.groups`) once there is a meta, kept or
   * read, read through the copy's own check: a member's device keeps no copy in step to lay them
   * out by (1.6e). This device's own pages lay the page out only until then, and under a meta from
   * a build that published none.
   */
  // Read again once this device's store is in (`poolFill.ts`): a member's device reads it after
  // the page, and until then its pages read as none, which a meta naming none would lay out.
  const filled = usePoolFilled();
  const localGroups = useMemo(() => {
    void filled;
    return loadAgeGroups();
  }, [filled]);
  const [publishedRaw, setPublishedRaw] = useState<unknown[] | undefined>(undefined);
  const publishedGroups = useMemo(
    () => (publishedRaw ? coerceAgeGroups(publishedRaw) : null),
    [publishedRaw]
  );
  const ageGroups = publishedGroups ?? localGroups;
  const {
    section,
    selectedAgeGroupId,
    selectedYear,
    groupsInYear,
    yearChoices,
    routeSegment,
    calendarSegment,
    openPage,
    openSection,
    openSegment,
    openYear,
    defaultAge,
    setDefaultAge,
  } = useRankingsPages(ageGroups, today);
  const live = useLiveBoard({
    pageId: selectedAgeGroupId,
    year: selectedYear,
    routeSegment,
    calendarSegment,
    ...(sources ? { sources } : {}),
  });
  const metaGroups = live.meta?.pages.groups;
  if (metaGroups !== undefined && metaGroups !== publishedRaw) setPublishedRaw(metaGroups);
  /*
   * The pages as the cloud holds them, for Setup and Games, whose edits are worked out against
   * them: the meta's whenever it carries them, since a season put on a page here changes the
   * cloud's pages and the next publish says so, while this device's copy, read as the page opened,
   * does not move with it.
   */
  const cloudGroups = useMemo(
    () => (metaGroups ? coerceAgeGroups(metaGroups) : ageGroups),
    [metaGroups, ageGroups]
  );

  const [stateFilter, setStateFilter] = useState("");
  const [showAll, setShowAll] = useState(false);
  /*
   * The club whose panel is open, from its card, and one whose card could not be read, with the
   * meta it was read by, as a list not read is kept (`cannotList`): a publish since reads it again.
   */
  const [openClub, setOpenClub] = useState<string | null>(null);
  const [cannotOpenAt, setCannotOpenAt] = useState<{
    teamId: string;
    source: LiveViewSource | null;
  } | null>(null);
  // Find a team, from the year's published list once somebody goes to search.
  const search = useLiveSearch(live.source, selectedYear);
  /*
   * Where a page's Games list, a card Scouting reads, or the copy's archive could not be read: the
   * area, page and year (`listWhere`), so another one is read rather than said to have failed, and
   * the meta it was read by, so a publish since reads it again. The area is not drawn meanwhile, so
   * drawing it again reads it afresh.
   */
  const [cannotList, setCannotList] = useState<{
    where: string;
    source: LiveViewSource | null;
  } | null>(null);
  // Scouting's clubs: the one reported on, the one set beside it, and opponents asked for.
  // Opened by League Standings' Scout button, on the club it asked for (`scoutRequest.ts`).
  const [scoutedTeam, setScoutedTeam] = useState(() => scoutAsked() ?? "");
  useEffect(() => scoutTaken(), []);
  const [comparedTeam, setComparedTeam] = useState("");
  const [pickedOpponents, setPickedOpponents] = useState<string[]>(NO_IDS);

  /*
   * Whether the pages drawn are the cloud's own: a meta is held, and the cloud's latest answer has
   * not said the published boards are missing, an older or newer version's, or unreadable. A meta
   * this device kept from an earlier visit stays drawn through such an answer, and its pages are
   * then as stale as none. Offline, or with no reader, the kept meta is all there is, and edits are
   * off anyway.
   */
  const pagesKnown =
    live.meta !== null &&
    (live.metaMiss === null || live.metaMiss === "offline" || live.metaMiss === "no-reader");
  const offline =
    live.metaMiss === "offline" ||
    live.metaMiss === "no-reader" ||
    live.boardMiss === "offline" ||
    live.link === "cut-off";
  /*
   * A member's edits, sent to the edit function against the copy the meta the server answered with
   * names (`live.copy`): off once handed over, offline, until the server has answered (`heard`, its
   * own word, not whether a board can be drawn), over boards a newer version published, and where
   * the server's answer left no copy known to make them on. They need no board, so a meta this
   * build cannot draw leaves them on.
   */
  const edits = useLiveEdits({
    copy: live.copy,
    locked: editLock({
      handedOver,
      unlinked: live.metaMiss === "no-reader",
      offline,
      heard: live.heard,
      newer: live.metaMiss === "newer",
      noCopy: live.copy === null,
    }),
    showToast,
    ...(sources?.call ? { deps: sources.call } : {}),
  });
  /*
   * The page's own club as the cloud has it, with a mark made here and not yet published drawn
   * over it: the cloud's pages, not this device's copy, which an edit sent from here does not move.
   */
  const myTeamId = myTeamShown(
    edits.pending,
    selectedAgeGroupId,
    cloudGroups.find((group) => group.id === selectedAgeGroupId)?.myTeamId
  );
  const board = live.board;
  const rows = useMemo(() => (board ? withMine(board.view.rows, myTeamId) : []), [board, myTeamId]);
  /** A club's row on the board on screen, by id: what a matchup's What if is worked out from. */
  const rowOf = useMemo(() => {
    const byId = new Map(rows.map((row) => [row.teamId, row]));
    return (teamId: string) => byId.get(teamId);
  }, [rows]);
  const clubs = useMemo(() => clubsOfBoard(rows), [rows]);
  /** Which state the top ten is for (`useStateTop`), shared with the page on this device. */
  const { stateTop, shownState, pickState, keptState, keepState } = useStateTop(clubs, myTeamId);
  // The page's clubs as its board lists them: the names the Games tab's form and import offer.
  const boardTeams = useMemo(
    () => rows.map((row) => ({ id: row.teamId, name: row.teamName })),
    [rows]
  );
  // Last week's places, as the page's arrows read them, and the page's own club's rank line.
  const lastWeek = useMemo(() => (board ? lastWeekOf(board.view) : null), [board]);
  const rankHistory =
    board?.view.history && board.view.history.teamId === myTeamId
      ? board.view.history.points
      : undefined;
  // The board's week, from its rows and last week's places alone (`weekMovers`).
  const thisWeek = useMemo(() => weekMovers(rows, lastWeek), [rows, lastWeek]);
  const boardMovement = useCallback(
    (row: ScoutRankingRow) => movementOf(row.teamId, row.overallRank ?? row.rank, lastWeek),
    [lastWeek]
  );

  /*
   * The board on screen is the one Team Rankings opens on, whenever it hands over; with none on
   * screen, none is. Letting go here too, not only where a refusal forgets every board
   * (`useLiveBoard`): a refusal heard between a board's drawing and this effect's running was
   * forgotten first and then held again by the late effect, about one time in six in the test.
   * Held as the board is put on screen (a layout effect), not in a passive effect React runs some
   * time after: a test that found the board drawn and closed the page at once could close it
   * before the hold, which then held a board for a page no longer open.
   */
  useLayoutEffect(() => {
    if (board)
      holdLiveBoard(
        { ageGroupId: selectedAgeGroupId, ...(live.segment ? { segment: live.segment } : {}) },
        board.view.rows
      );
    else forgetLiveBoard();
  }, [board, selectedAgeGroupId, live.segment]);

  /*
   * When the page hands over to this device's copy (1.6e): an account the rules refuse, or, on an
   * area that reads the published views, a browser with no member signed in to read them as and no
   * board kept to show, both of which the visitor's own app is for; and something asked for that the
   * board cannot do yet. An offline read keeps whatever board was drawn from this device's own keep,
   * and says so; with none kept, it says that.
   */
  const readsViews = section === "rankings" || section === "scouting" || section === "games";
  const nothingToDraw =
    !board && (live.meta === null || live.keptMissed || live.boardMiss !== null);
  const handOverNow =
    live.metaMiss === "refused" || (readsViews && live.metaMiss === "no-reader" && nothingToDraw);

  /*
   * What it says instead of drawing, where it cannot draw: why the network gave no meta to draw by,
   * that the cloud has no pages (once a meta, kept or read, has laid the page out), and why the
   * page's own board is not drawn. A board drawn from what this device kept stays drawn under the
   * first two, which the meta it was laid out by may still serve.
   */
  const missNotice =
    live.metaMiss === "none" ||
    live.metaMiss === "older" ||
    live.metaMiss === "newer" ||
    live.metaMiss === "unreadable"
      ? LIVE_NOTICES[live.metaMiss]
      : null;
  // Not before this device's own pages are read, where the meta names none to lay out by.
  const noPages =
    ageGroups.length === 0 && live.meta !== null && (publishedGroups !== null || filled);
  // Those pages wanted now, rather than once the board is drawn, which without them it is not.
  const pagesFromHere = live.meta !== null && publishedGroups === null && !filled;
  useEffect(() => {
    if (pagesFromHere) void poolFilled();
  }, [pagesFromHere]);
  const pageNotice = missNotice ?? (noPages ? LIVE_NOTICES.noPages : null);
  const boardNotice =
    pageNotice ??
    (offline && nothingToDraw
      ? LIVE_NOTICES.offline
      : live.boardMiss === "missing"
        ? LIVE_NOTICES.missing
        : live.boardMiss === "damaged" || live.boardMiss === "gone"
          ? LIVE_NOTICES.damaged
          : null);

  // A list, card or archive not read here: said where it was asked, and read again on asking.
  const listWhere = `${section}|${selectedAgeGroupId}|${selectedYear ?? ""}`;
  const listUnread = cannotList?.where === listWhere && cannotList.source === live.source;
  const readListAgain = () => setCannotList(null);
  /*
   * A club's card not read, while the meta it was read by is the one on screen. Once the cloud
   * publishes, the club open (the one that could not be) draws its panel again, which reads it.
   */
  const cannotOpen =
    cannotOpenAt && cannotOpenAt.source === live.source ? cannotOpenAt.teamId : null;
  const cannotReadClub = useCallback(
    (teamId: string) => setCannotOpenAt({ teamId, source: live.source }),
    [live.source]
  );

  // Where Team Rankings is to open: the club open, or the one that could not be, the search, the
  // clubs Scouting was on, and the state boards as they are.
  const clubOpen = cannotOpen ?? openClub;
  const where = useMemo(
    (): RankingsHandover => ({
      stateTop,
      stateFilter,
      showAll,
      ...(clubOpen ? { openTeamId: clubOpen } : {}),
      ...(search.asked && !search.view ? { focusSearch: true } : {}),
      ...(scoutedTeam ? { reportTeamId: scoutedTeam } : {}),
      ...(comparedTeam ? { compareTeamId: comparedTeam } : {}),
      ...(pickedOpponents.length > 0 ? { pickedOpponentIds: pickedOpponents } : {}),
    }),
    [
      stateTop,
      stateFilter,
      showAll,
      clubOpen,
      search.asked,
      search.view,
      scoutedTeam,
      comparedTeam,
      pickedOpponents,
    ]
  );
  // Said before the handover, so the page above has it when it hands over.
  useEffect(() => onWhere(where), [where, onWhere]);
  // The board drawn, or why it is not said: what waited on its first draw goes ahead.
  const drawnOrSaid = board !== null || boardNotice !== null || handedOver;
  useEffect(() => {
    if (drawnOrSaid) releaseOpening();
  }, [drawnOrSaid]);
  /*
   * The code of the section the page opens on, fetched with the page's as the board hands over,
   * and again for each section the board moves to before the page opens: the page fetches a
   * section's code only as the section is first drawn (`sections.ts`), so it would open on the
   * games or the scouting report saying that section is loading. Only then, so a board that never
   * hands over fetches no section it draws itself.
   */
  const handingOver = handOverNow || handedOver;
  useEffect(() => {
    if (handingOver) void preloadPage(section).catch(() => undefined);
  }, [handingOver, section, preloadPage]);
  useEffect(() => {
    if (handOverNow && !handedOver) onHandOver();
  }, [handOverNow, handedOver, onHandOver]);

  const searchLoading = search.asked && !search.view && !search.failed;

  // What a club's panel offers to fold it into: the board's clubs, by the names the board shows.
  const foldInto = useMemo(
    (): MergeCandidate[] =>
      rows.map((row) => ({
        id: row.teamId,
        name: row.teamName,
        ...(row.state ? { state: row.state } : {}),
      })),
    [rows]
  );
  const followFold = useCallback((intoId: string) => setOpenClub(intoId), []);

  const places = useMemo(() => placesOf(clubs), [clubs]);
  const placeOfClub = useCallback((teamId: string) => places.get(teamId), [places]);
  const availableStates = useMemo(() => statesInUse(clubs), [clubs]);
  const stateTopRows = useMemo(
    () => (shownState ? filterRankingsByState(rows, clubs, shownState).slice(0, STATE_TOP) : []),
    [rows, clubs, shownState]
  );
  const visibleRankings = useMemo(
    () => filterRankingsByState(rows, clubs, stateFilter),
    [rows, clubs, stateFilter]
  );
  const stateById = useMemo(() => new Map(clubs.map((club) => [club.id, club.state])), [clubs]);

  /*
   * Where the clubs of the league seasons this page claims stand on its board, written for League
   * Standings' "Our team" card (`leagueClubRanksFrom`), as the device's own board writes them: off
   * the page's own board once it is drawn (the board is never another page's or half's, which
   * `useLiveBoard` holds back until its own comes), and only off a half the season plays its games
   * in. The clubs each season's teams are come with the meta (`LivePages.league`), worked out on
   * the server as the device works them out (`deriveAllKnown`).
   */
  const leagueOnPages = live.meta?.pages.league;
  useEffect(() => {
    if (!board) return;
    const group = cloudGroups.find((one) => one.id === selectedAgeGroupId);
    if (!group) return;
    const segment = live.segment;
    const label =
      segment === undefined || selectedYear === undefined
        ? group.name
        : `${group.name} · ${segmentLabel(selectedYear, segment)}`;
    const at = new Date().toISOString();
    const page = clubRankPage(ageGroupLevel(group), ageGroupYear(group), segment);
    group.seasonIds.forEach((seasonId) => {
      const season = leagueOnPages?.find(
        (entry) => entry.page === group.id && entry.season === seasonId
      );
      if (!season) return;
      if (segment !== undefined && season.halves.length > 0 && !season.halves.includes(segment))
        return;
      writeLeagueClubRanks(
        seasonId,
        leagueClubRanksFrom(
          rows,
          new Map(season.clubs.map(({ team, club }) => [team, club])),
          (teamId) => stateById.get(teamId),
          lastWeek,
          label,
          at,
          page
        )
      );
    });
  }, [
    board,
    live.segment,
    cloudGroups,
    selectedAgeGroupId,
    selectedYear,
    leagueOnPages,
    rows,
    stateById,
    lastWeek,
  ]);
  const leagueIds = useMemo(
    () => new Set((board?.view.rows ?? []).filter((row) => row.league).map((row) => row.teamId)),
    [board]
  );
  /*
   * The page's own club's card, for the games still on its schedule, read off the pages the board
   * is fitted over as the page's own card reads them off the pool (`buildUpcomingSchedule`): once
   * the board is drawn, since its bucket is read over the same network (`openingHold.ts`).
   */
  const firstDrawn = useOpeningReleased();
  const mineCard = useClubCard(firstDrawn ? live.source : null, selectedYear, myTeamId ?? null);
  /*
   * The clubs watched on this page, on this device (`watchList.ts`), each read by the GameChanger
   * id kept with it off what this device holds of the clubs: its own club's card, the board's rows
   * carrying no GameChanger ids. A club folded into it is watched as it; any other reads as kept.
   */
  const heldClubs = useMemo(
    () => (mineCard.card ? clubLookupOf([mineCard.card.team]) : null),
    [mineCard.card]
  );
  const watchList = useWatchList(selectedAgeGroupId, heldClubs);
  const { toggle: toggleWatch } = watchList;
  const watchCard = useMemo(
    () => ({ watched: watchList.watched, rowOf, onStop: toggleWatch }),
    [watchList.watched, rowOf, toggleWatch]
  );
  const poolIds = useMemo(
    () => new Set(rankingPoolGroupIds(selectedAgeGroupId, ageGroups)),
    [selectedAgeGroupId, ageGroups]
  );
  const myUpcoming = useMemo(
    () =>
      mineCard.card && myTeamId
        ? buildUpcomingSchedule(
            myTeamId,
            rows,
            poolGamesOfCard(mineCard.card, poolIds),
            teamsOfCard(mineCard.card),
            today
          )
        : [],
    [mineCard.card, myTeamId, rows, poolIds, today]
  );
  const myTeam = useMemo(() => {
    const stateOf = (teamId: string) => stateById.get(teamId);
    const glance = myTeamGlance(rows, myTeamId, stateOf, myUpcoming, lastWeek);
    // With its GameChanger ids off its card, which its look is read by (`myTeamLook.ts`).
    return (
      glance &&
      withGcIds(
        withSeason(glance, rows, stateOf, myUpcoming),
        mineCard.card?.team,
        selectedAgeGroupId,
        ageGroups
      )
    );
  }, [
    rows,
    myTeamId,
    stateById,
    myUpcoming,
    lastWeek,
    mineCard.card,
    selectedAgeGroupId,
    ageGroups,
  ]);
  // Its record against the clubs rated here beside the one its ratings expected, over the board's
  // half, off the same card (`recordVsExpected`).
  const myExpected = useMemo(() => {
    if (!mineCard.card || !myTeamId) return undefined;
    return recordVsExpected(
      myTeamId,
      poolGamesOfCard(mineCard.card, poolIds).filter((game) =>
        inSegment(game.date, selectedYear, live.segment)
      ),
      rowOf,
      today
    );
  }, [mineCard.card, myTeamId, poolIds, selectedYear, live.segment, rowOf, today]);
  // The page's own club's week just played, off the same card (`teamWeek`).
  const myWeek = useMemo(
    () =>
      mineCard.card && myTeamId
        ? teamWeek(myTeamId, poolGamesOfCard(mineCard.card, poolIds), rows, today)
        : null,
    [mineCard.card, myTeamId, rows, poolIds, today]
  );
  /*
   * A club marked as the page's own, or the mark taken off it, sent as the device's page sends it
   * (`page.myTeam`), with the club as its card has it, so one League Standings made joins the
   * roster under the mark, as the device's page adopts it.
   */
  const markMine = (teamId: string, knownName?: string) => {
    const source = live.source;
    if (!selectedAgeGroupId) return;
    const pageName = ageGroups.find((group) => group.id === selectedAgeGroupId)?.name ?? "";
    const unmark = myTeamId === teamId;
    void (async () => {
      const adopt =
        unmark || !source
          ? null
          : ((await readClubCard(source, selectedYear, teamId))?.team ?? null);
      // A club marked from its own panel may have no row on the board, having no game yet; the
      // panel hands its name over.
      const name = knownName ?? rows.find((row) => row.teamId === teamId)?.teamName ?? "That club";
      await edits.edit(
        {
          kind: "page.myTeam",
          ageGroupId: selectedAgeGroupId,
          teamId: unmark ? null : teamId,
          ...(adopt?.id === teamId ? { adopt } : {}),
        },
        {
          done: unmark
            ? `No club is marked as yours on ${pageName}.`
            : `${name} is your team on ${pageName}.`,
          undo: true,
        }
      );
    })();
  };

  const counts = (live.meta && live.meta.pages.halves[selectedAgeGroupId]) ?? {
    fall: 0,
    spring: 0,
  };
  const segment = live.segment;
  /*
   * The board a club's panel says what each game did against: the one on screen, only while it is
   * the board of the page and half on screen, so a half or page moved to whose board is still on
   * its way draws no lines worked out against the last one. With it go the age groups the boards
   * were built from (the cloud's, never this device's), what its rating is over, and whether the
   * club open is the page's own.
   */
  const panelBoard = useMemo(
    () =>
      board &&
      openClub &&
      board.key === boardKey(selectedYear, selectedAgeGroupId, segment ?? "year")
        ? {
            view: board.view,
            groups: cloudGroups,
            span:
              segment === undefined || selectedYear === undefined
                ? "Season"
                : segmentLabel(selectedYear, segment),
            own: openClub === myTeamId,
          }
        : undefined,
    [board, openClub, selectedYear, selectedAgeGroupId, segment, cloudGroups, myTeamId]
  );
  const meta = live.meta?.meta;
  /*
   * How long the boards wait, where the rebuild job has put its next run off (`boardsWait.ts`):
   * read only while the board is behind the copy, which is the one time the label says it, and
   * again each time the server answers for the meta, since a job defers minutes after the save
   * that left the board behind. One small document a look.
   */
  const [waitUntil, setWaitUntil] = useState<string | null>(null);
  const behindCopy = live.standing === "behind-copy";
  const heardAt = live.heardAt;
  useEffect(() => {
    if (!behindCopy) return;
    let alive = true;
    void readBoardsWait(sources ? sources.reader : liveReader).then((until) => {
      if (alive) setWaitUntil(until);
    });
    return () => {
      alive = false;
    };
  }, [behindCopy, heardAt, sources]);
  const label = meta
    ? liveLabel({
        check: offline ? "offline" : board?.checked ? "checked" : "checking",
        standing: live.standing,
        rules: meta.built["board:"]?.rules,
        boardDay: meta.today,
        today,
        heardAt: live.heardAt,
        waitUntil,
        now: new Date(sources ? sources.now() : nowIso()),
      })
    : undefined;
  const group = ageGroups.find((one) => one.id === selectedAgeGroupId);

  /**
   * A club tapped on the board opens its panel from its card (`LiveClubPanel`); with no meta to
   * read a card through, or a card that could not be read, the panel says so and offers to try again,
   * and reads it again by itself once the cloud publishes.
   */
  const openTeam = (teamId: string) => {
    markClubSheet();
    if (!live.source) {
      cannotReadClub(teamId);
      return;
    }
    setCannotOpenAt(null);
    setOpenClub(teamId);
  };
  /*
   * A club named in Setup, in the squad year its row is of: its card is that year's. On the page
   * whose board names it, where the row knows one, as a club found by search opens: the year alone
   * kept the level on screen, and the panel spoke of that page's games. On the half its row was
   * read off too, where the URL pins the other (`openPage`).
   */
  const openTeamIn = (teamId: string, year?: number, pageId?: string, segment?: SeasonSegment) => {
    if (pageId !== undefined && ageGroups.some((one) => one.id === pageId))
      openPage(pageId, segment);
    else if (year !== undefined && year !== selectedYear) openYear(year);
    openTeam(teamId);
  };
  // The sheet shut by Back, the history having moved already, or by its own controls, which take
  // back the entry it added (`clubSheetHistory.ts`).
  const shutClub = useCallback(() => {
    setCannotOpenAt(null);
    setOpenClub(null);
  }, []);
  const closeClub = useCallback(() => {
    shutClub();
    leftClubSheet();
  }, [shutClub]);
  // A list a section could not read, marked where it was asked, which is where it is said.
  const cannotListHere = () => setCannotList({ where: listWhere, source: live.source });

  /**
   * A club picked in Find a team opens on the page its list says, with its panel from its card, as
   * Team Rankings opens one. A list that could not be read is said so, and searching reads it again.
   */
  const searchOptions = search.view?.options ?? NO_OPTIONS;
  const pageOfSearched = search.view?.pageOf;
  const openSearchedTeam = (teamId: string) => {
    const pageId = pageOfSearched?.get(teamId);
    if (pageId) openPage(pageId);
    openTeam(teamId);
  };
  const held = search.view?.held;
  /*
   * Clubs thrown out and brought back from Find a team here, held against the list the search read
   * when each came off it: the id is off the cloud's list at once, and said so, until the list is
   * published again. The next list is the word on it either way, so a club deleted again since, on
   * another device or by a restored backup, reads as deleted with its offer back, rather than as
   * brought back for as long as the page is open.
   */
  const [broughtBack, setBroughtBack] = useState<{ of: unknown; ids: ReadonlySet<string> }>(() => ({
    of: null,
    ids: new Set(),
  }));
  const heldNow = useRef(held);
  useLayoutEffect(() => {
    heldNow.current = held;
  }, [held]);
  const backNow = broughtBack.of === held ? broughtBack.ids : NONE_BACK;
  const explainGcId = useCallback(
    (gcTeamId: string) =>
      backNow.has(gcTeamId) ? BROUGHT_BACK : held ? whereIsGcId(gcTeamId, held) : undefined,
    [held, backNow]
  );
  /*
   * A club thrown out is refused by every import that names it, which is what a deletion is for,
   * and a team the owner then imported on purpose could not be found anywhere: Hurricanes,
   * bKpjvY5AVqOV, 21 October 2026. Find a team says it was deleted and offers to take it back.
   */
  const editAnswer = edits.edit;
  const offerForGcId = useCallback(
    (gcTeamId: string): GcIdOffer | undefined =>
      held?.dropped.has(gcTeamId) && !backNow.has(gcTeamId)
        ? {
            label: "Bring it back",
            run: () =>
              void editAnswer(
                { kind: "answers", list: "droppedClubs", add: [], remove: [gcTeamId] },
                {
                  done: BROUGHT_BACK,
                  undo: true,
                  afterUndo: () =>
                    setBroughtBack((was) => ({
                      of: was.of,
                      ids: new Set([...was.ids].filter((id) => id !== gcTeamId)),
                    })),
                }
              ).then((made) => {
                if (!made) return;
                // Against the list on screen as the edit lands, which may be one published since.
                setBroughtBack((was) => {
                  const of = heldNow.current;
                  return { of, ids: new Set([...(was.of === of ? was.ids : []), gcTeamId]) };
                });
              }),
          }
        : undefined,
    [held, backNow, editAnswer]
  );
  // The caret in the box once the list asked for is in, and only then: a publish that changes the
  // list later leaves the person wherever they are on the page. Put there as the box is drawn (a
  // layout effect), not in a passive effect React runs some time after: on a busy machine the box
  // was on screen without the caret, and a test that found it drawn saw focus still on the page,
  // about one run in twenty under load.
  const searchReady = search.view !== null;
  useLayoutEffect(() => {
    if (searchReady) document.getElementById(SEARCH_BOX_ID)?.focus();
  }, [searchReady]);
  // The box's own work on the list, after the frame that draws it (`warmTeamSearch`).
  useEffect(() => {
    if (searchOptions.length === 0) return;
    const soon = window.setTimeout(() => warmTeamSearch(searchOptions), 0);
    return () => window.clearTimeout(soon);
  }, [searchOptions]);

  const statusCard = (text: string) => (
    <div className={`${card} p-5`} role="status" aria-live="polite">
      <p className="text-sm font-bold text-slate-600 dark:text-slate-300">{text}</p>
    </div>
  );
  // What the board cannot draw, said while the pool it hands over to comes in.
  const onCopySoon = statusCard("This opens on this device's copy as soon as it is in…");
  const readingBoard = handedOver
    ? onCopySoon
    : statusCard(boardNotice ?? "Reading the cloud's board…");
  // A list or card not read, with a button to read it again.
  const unread = (text: string) => (
    <div className={`${card} p-5`} role="status" aria-live="polite">
      <p className="text-sm font-bold text-slate-600 dark:text-slate-300">{text}</p>
      <button type="button" onClick={readListAgain} className={`${button.ghost} mt-3`}>
        Try again
      </button>
    </div>
  );
  /*
   * Why the network gave no meta, said above what is drawn from the one this device kept: on the
   * areas that read views, where with nothing drawn the area says it itself.
   */
  const missBanner =
    missNotice !== null && (section === "games" ? live.source !== null : board !== null)
      ? statusCard(missNotice)
      : null;
  /*
   * A start of Team Rankings made from this page and not yet on the boards: the views are rebuilt
   * by the server after it, not by the start itself, so until they are published the boards, Find
   * a team and the club cards show the pool as it was, and the page says so on every area.
   */
  const startedAgain = startedAgainNotice(edits.pending);

  return (
    <div className="flex flex-col gap-6" data-testid="live-board">
      <RankingsHeader
        // As a meta read says: when, or null where it names no pull. With no meta read (an older
        // version's, none, one that will not read, or none yet) it is not known, and not said.
        pulledAt={live.meta ? (live.meta.pages.pulledAt ?? null) : undefined}
        defaultAge={defaultAge}
        onSetDefaultAge={setDefaultAge}
        ageGroups={ageGroups}
        section={section}
        selectedYear={selectedYear}
        selectedAgeGroupId={selectedAgeGroupId}
        groupsInYear={groupsInYear}
        yearChoices={yearChoices}
        selectedSegment={segment}
        segmentGames={counts}
        onOpenSegment={openSegment}
        onOpenYear={openYear}
        onOpenPage={openPage}
        onOpenSection={openSection}
      />
      {handedOver && <PoolStrip status={status} onSkip={onSkip} />}
      {startedAgain !== null && statusCard(startedAgain)}
      <div
        id={SECTION_PANEL_ID}
        role="tabpanel"
        aria-labelledby={sectionTabId(section)}
        className="flex flex-col gap-6"
      >
        {readsViews && missBanner}
        {section === "games" ? (
          listUnread ? (
            unread(LIVE_UNREAD.games)
          ) : noPages ? (
            statusCard(LIVE_NOTICES.noPages)
          ) : live.source ? (
            <Suspense fallback={statusCard("Reading the cloud's games…")}>
              <LiveGames
                source={live.source}
                year={selectedYear}
                pageId={selectedAgeGroupId}
                groupName={group?.name ?? ""}
                today={today}
                groups={cloudGroups}
                edits={edits}
                confirm={confirm}
                onCannot={cannotListHere}
                suggestedTeams={boardTeams}
                myTeamName={rows.find((row) => row.isMine)?.teamName ?? ""}
                onGoToImport={() => openSection("import")}
                ratingRowOf={rowOf}
              />
            </Suspense>
          ) : (
            statusCard(
              missNotice ?? (offline ? LIVE_NOTICES.offline : "Reading the cloud's games…")
            )
          )
        ) : section === "scouting" ? (
          listUnread ? (
            unread(LIVE_UNREAD.scouting)
          ) : live.source && board ? (
            <Suspense fallback={statusCard("Reading the cloud's report…")}>
              <LiveScouting
                source={live.source}
                year={selectedYear}
                pageId={selectedAgeGroupId}
                groupName={group?.name ?? ""}
                ageGroups={ageGroups}
                segment={segment}
                routeSegment={routeSegment}
                rows={rows}
                clubs={clubs}
                placeOf={placeOfClub}
                today={today}
                reportTeamId={scoutedTeam}
                onReportTeam={setScoutedTeam}
                compareId={comparedTeam}
                onCompareChange={setComparedTeam}
                pickedOpponentIds={pickedOpponents}
                onPickedOpponentIdsChange={setPickedOpponents}
                edits={edits}
                onCannot={cannotListHere}
              />
            </Suspense>
          ) : (
            readingBoard
          )
        ) : section === "setup" ? (
          <Suspense fallback={statusCard("Reading the pool's health…")}>
            <LiveSetup
              edits={edits}
              confirm={confirm}
              today={today}
              {...(meta ? { boardDay: meta.today } : {})}
              pageId={selectedAgeGroupId}
              groupName={group?.name ?? ""}
              groups={cloudGroups}
              seasons={seasons}
              onOpenTeam={openTeamIn}
              copy={sources ? sources.copy : copyReader}
              reader={sources ? sources.reader : liveReader}
              showToast={showToast}
              pagesKnown={pagesKnown}
              role={sources ? sources.role : cloudRole}
            />
          </Suspense>
        ) : section === "archive" ? (
          listUnread ? (
            unread(LIVE_UNREAD.archive)
          ) : (
            <Suspense fallback={statusCard("Reading the cloud's finished seasons…")}>
              <LiveArchive copy={sources ? sources.copy : copyReader} onCannot={cannotListHere} />
            </Suspense>
          )
        ) : section === "import" ? (
          <Suspense fallback={statusCard("Reading the cloud's refresh…")}>
            <LiveImport
              edits={edits}
              now={sources ? sources.now : nowIso}
              pulls={sources ? (sources.pulls ?? noPulls) : (browserLiveSources().pulls ?? noPulls)}
              device={loadCloudState().device}
            />
          </Suspense>
        ) : board ? (
          <RankingsSection
            groupName={group?.name ?? ""}
            searchOptions={searchOptions}
            onSearchTeam={openSearchedTeam}
            explainGcId={explainGcId}
            offerForGcId={offerForGcId}
            onSearchWanted={search.ask}
            searchLoading={searchLoading}
            searchFailed={search.failed}
            hasAgeGroups={ageGroups.length > 0}
            unrankedLevelNote={unrankedLevelNoteFor(selectedAgeGroupId, ageGroupLevel(group))}
            segment={
              segment === undefined || selectedYear === undefined
                ? null
                : {
                    name: segmentLabel(selectedYear, segment),
                    played: counts[segment],
                    otherName: segmentLabel(selectedYear, segment === "fall" ? "spring" : "fall"),
                    otherPlayed: counts[segment === "fall" ? "spring" : "fall"],
                  }
            }
            scoredAhead={live.meta?.pages.ahead?.[selectedAgeGroupId] ?? 0}
            rankings={rows}
            rankingsStale={false}
            // And its card read, or found not to be had: the look is read by its ids.
            myTeamSettled={board.checked && (mineCard.card !== null || mineCard.failed)}
            {...(label ? { standInNote: label } : {})}
            nationalTop={rows.slice(0, NATIONAL_TOP)}
            stateTopRows={stateTopRows}
            visibleRankings={visibleRankings}
            availableStates={availableStates}
            shownState={shownState}
            onShownStateChange={pickState}
            keptState={keptState}
            onKeepState={keepState}
            unknownStateCount={unknownStateCountOf(clubs)}
            stateFilter={stateFilter}
            onStateFilterChange={setStateFilter}
            showAll={showAll}
            onToggleShowAll={() => setShowAll((shown) => !shown)}
            placeOf={placeOfClub}
            isLeagueTeam={(teamId) => leagueIds.has(teamId)}
            hasGamesFiledHere={() => false}
            onOpenTeam={openTeam}
            onMarkMine={markMine}
            onRemoveTeam={() => undefined}
            readOnly={edits.locked !== null}
            myTeam={myTeam}
            {...(myTeamId !== undefined && !myTeam && mineCard.card
              ? { myTeamWaiting: { teamId: myTeamId, name: mineCard.card.team.name } }
              : {})}
            thisWeek={thisWeek}
            weekly={board?.view.weekly ?? null}
            myWeek={myWeek}
            {...(myExpected ? { myExpected } : {})}
            myTeamNextPending={myTeamId !== undefined && !mineCard.card && !mineCard.failed}
            myTeamNextUnread={mineCard.failed}
            {...(rankHistory ? { rankHistory } : {})}
            movementOf={boardMovement}
            watch={watchCard}
            onScoutNext={(opponentId) => {
              // Our club's report, with its next opponent beside it in Compare with.
              if (myTeamId !== undefined) setScoutedTeam(myTeamId);
              setComparedTeam(opponentId);
              openSection("scouting");
            }}
          />
        ) : (
          readingBoard
        )}
      </div>
      {clubOpen !== null && (
        <ClubSheet
          label={rows.find((row) => row.teamId === clubOpen)?.teamName ?? "Club"}
          onShut={shutClub}
          onClose={closeClub}
        >
          {cannotOpen !== null && handedOver ? (
            <section id={TEAM_PANEL_ID} className={`${card} p-5`} role="status" aria-live="polite">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                This club opens on this device&apos;s copy as soon as it is in&hellip;
              </p>
            </section>
          ) : cannotOpen !== null ? (
            <section id={TEAM_PANEL_ID} className={`${card} p-5`} role="status" aria-live="polite">
              <p className="text-sm text-slate-500 dark:text-slate-400">{LIVE_UNREAD.club}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => openTeam(cannotOpen)} className={button.ghost}>
                  Try again
                </button>
                <button type="button" onClick={closeClub} className={button.ghost}>
                  Close
                </button>
              </div>
            </section>
          ) : (
            openClub &&
            live.source && (
              <Suspense
                fallback={
                  <section
                    id={TEAM_PANEL_ID}
                    className={`${card} p-5`}
                    role="status"
                    aria-live="polite"
                  >
                    <p className="text-sm text-slate-500 dark:text-slate-400">Opening the club…</p>
                  </section>
                }
              >
                <LiveClubPanel
                  key={openClub}
                  edits={edits}
                  confirm={confirm}
                  candidates={foldInto}
                  onFolded={followFold}
                  source={live.source}
                  year={selectedYear}
                  teamId={openClub}
                  ageGroupId={selectedAgeGroupId}
                  ageGroupName={group?.name ?? ""}
                  ageGroups={ageGroups}
                  segment={segment}
                  onClose={closeClub}
                  onCannot={cannotReadClub}
                  watch={{
                    on: watchList.watched.some((club) => club.id === openClub),
                    full: watchList.full,
                    onToggle: (name, club) => {
                      const gc = keptGcIds(club, selectedAgeGroupId, ageGroups);
                      toggleWatch({ id: openClub, name, ...(gc.length ? { gc } : {}) });
                    },
                  }}
                  // As the table's rows have it: no mark to set while the board's edits are off.
                  {...(edits.locked === null
                    ? {
                        mine: {
                          on: openClub === myTeamId,
                          onToggle: (name: string) => markMine(openClub, name),
                        },
                      }
                    : {})}
                  {...(panelBoard ? { board: panelBoard } : {})}
                />
              </Suspense>
            )
          )}
        </ClubSheet>
      )}
    </div>
  );
}

/** How far this device's copy has got while the board waits for it, and a way to stop waiting. */
function PoolStrip({ status, onSkip }: { status: CloudStatus; onSkip: () => void }) {
  const [done, total] = status.kind === "working" ? (status.progress ?? [0, 0]) : [0, 0];
  return (
    <div
      className={`${card} flex flex-wrap items-center justify-between gap-3 p-3`}
      role="status"
      aria-live="polite"
    >
      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
        {total > 0
          ? `Loading this device's copy… ${done} of ${total}`
          : "Loading this device's copy…"}
      </span>
      <button type="button" onClick={onSkip} className={button.ghost}>
        Show this device&apos;s copy now
      </button>
    </div>
  );
}
