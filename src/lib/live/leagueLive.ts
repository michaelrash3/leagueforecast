import { mergeSeason } from "../cloud/leagueMerge";
import type { SeasonSnapshot } from "../storage";
import type { GameLog, Matchup, Settings, TeamBase } from "../types";
import {
  applyChanges,
  docChanges,
  docToSeason,
  encodeKey,
  LEAGUE_DOC_SCHEMA,
  seasonDocId,
  seasonToDoc,
  type LeagueDoc,
  type LeagueDocChange,
} from "./leagueDocs";

/**
 * The rules a League Standings season is kept live by, between this device and the season's
 * document in the cloud (`leagueDocs.ts`), with nothing of React or Firestore in them, so each is
 * tried on its own (`useLiveLeague` runs them).
 *
 * Three versions of the season meet in each: `base`, the document as this device last took it in;
 * `local`, the season on screen, with whatever has been changed here since; and `remote`, the
 * document as it is now. What changed here since `base` is laid over what changed elsewhere, record
 * by record, by the merge the cloud copy has always used (`leagueMerge.ts`), so two devices
 * scoring two games each keep both, and a game deleted on one device is not brought back by
 * another that never touched it.
 */

/** The fields that hold a whole list's order, each written whole. */
const ORDERS = new Set(["order", "teamOrder"]);

/** The fields every write sets beside what it changes: when, as which write, at which layout. */
const STAMPS = new Set(["updatedAt", "rev", "schema"]);

/** The parts of a season the page edits. */
export type SeasonParts = {
  teams: TeamBase[];
  matchups: Matchup[];
  logs: Record<string, GameLog>;
  bracketLogs: Record<string, GameLog>;
  settings: Settings;
};

/** The season's entry in the season list: what the document carries besides the parts. */
export type SeasonEntry = { id: string; name: string; createdAt: string };

/**
 * A season as the live store compares it: without when it was last saved, which moves with every
 * write and is no edit of anybody's.
 */
export const liveSeason = (entry: SeasonEntry, parts: SeasonParts): SeasonSnapshot => ({
  id: entry.id,
  name: entry.name,
  createdAt: entry.createdAt,
  teams: parts.teams,
  matchups: parts.matchups,
  logs: parts.logs,
  bracketLogs: parts.bracketLogs,
  settings: parts.settings,
});

/** `season` without when it was last saved. */
export const unsaved = (season: SeasonSnapshot): SeasonSnapshot => {
  const { updatedAt: _saved, ...rest } = season;
  return rest;
};

/** The parts of `season`. */
export const partsOf = (season: SeasonSnapshot): SeasonParts => ({
  teams: season.teams,
  matchups: season.matchups,
  logs: season.logs,
  bracketLogs: season.bracketLogs,
  settings: season.settings,
});

/** What changes `from` into `to`, as fields of the document; when each was saved left out. */
const changesBetween = (from: SeasonSnapshot, to: SeasonSnapshot): LeagueDocChange[] =>
  docChanges(seasonToDoc(unsaved(from)), seasonToDoc(unsaved(to)));

/** Whether two versions of a season hold the same, whatever order their records' fields are in. */
export const sameSeason = (a: SeasonSnapshot, b: SeasonSnapshot): boolean =>
  changesBetween(a, b).length === 0;

/**
 * The season with what changed here since `base` laid over `remote`: every change made elsewhere
 * taken, every change made here kept, and a record both changed toward this device's, which is
 * the change about to be written. With no `base`, the first time this device meets the document,
 * nothing says what either side deleted, so everything either holds is kept, and a record the
 * two hold differently is the cloud's, the version every other device already has.
 */
export const layOver = (
  base: SeasonSnapshot | null,
  local: SeasonSnapshot,
  remote: SeasonSnapshot
): SeasonSnapshot =>
  unsaved(
    mergeSeason(
      base ? unsaved(base) : undefined,
      unsaved(local),
      unsaved(remote),
      base ? "local" : "cloud",
      { conflicts: 0 }
    )
  );

/**
 * What to write to turn the document as it is, `remote` at write `rev` and layout `schema`, into
 * `merged`: each record, setting and order that differs, and with them when it was saved, `now`,
 * and the next write's number, which the rules hold every write to; nothing at all when nothing
 * differs.
 *
 * A document of an earlier layout is raised to this build's in the same write. Nothing else could
 * raise it: both sides of every diff are stamped with this build's layout (`seasonToDoc`), so no
 * write carried one, and a season made before a field stayed open to the builds that drop it. Never
 * a write of its own, which would cost a write for every season opened.
 */
export const writesFor = (
  remote: SeasonSnapshot,
  rev: number,
  merged: SeasonSnapshot,
  now: string,
  schema: number
): LeagueDocChange[] => {
  const changes = changesBetween(remote, merged);
  if (changes.length === 0) return [];
  const raise = schema < LEAGUE_DOC_SCHEMA ? [{ path: ["schema"], value: LEAGUE_DOC_SCHEMA }] : [];
  return [
    ...changes,
    ...raise,
    { path: ["updatedAt"], value: now },
    { path: ["rev"], value: rev + 1 },
  ];
};

/**
 * `season` with `changes` made to it, as its document would be: what a version of the document
 * holds once a write of this device's has landed on it.
 */
export const withChanges = (
  season: SeasonSnapshot,
  changes: readonly LeagueDocChange[]
): SeasonSnapshot => {
  const doc = applyChanges(
    seasonToDoc(unsaved(season)) as unknown as Record<string, unknown>,
    changes
  );
  const read = docToSeason(doc, seasonDocId(season.id));
  return read.ok ? unsaved(read.season) : season;
};

/** Whether the records two lists share are in two orders. */
const reordered = (a: readonly { id: string }[], b: readonly { id: string }[]): boolean => {
  const shared = (list: readonly { id: string }[], other: readonly { id: string }[]) => {
    const ids = new Set(other.map((one) => one.id));
    return list.flatMap((one) => (ids.has(one.id) ? [one.id] : [])).join("\n");
  };
  return shared(a, b) !== shared(b, a);
};

/**
 * Whether another device moved the records all three versions of a list hold, as the merge itself
 * asks it of a list (`mergedOrder`): `remote` against `base`, among the records `local` has too.
 */
const movedElsewhere = <T extends { id: string }>(
  base: readonly T[],
  local: readonly T[],
  remote: readonly T[]
): boolean => {
  const here = new Set(local.map((one) => one.id));
  return reordered(
    base.filter((one) => here.has(one.id)),
    remote
  );
};

/**
 * `changes`, a write planned from the season on screen, `local`, over the document as it stood,
 * `remote`, as this device counts it among what it knows the document holds (`known`, before the
 * write): with an order another device had moved as the screen had it, not as it was sent. The
 * same list where the write carried no such order.
 *
 * An order is written whole, and the one written is the merged one. Where another device had
 * moved the list, that is the other device's order, which the screen has not yet taken in: counted
 * as written, it read against the screen's as one the screen had moved since, and the next write
 * put the screen's back. A game added here, sent in the moment another device's reorder landed,
 * undid the reorder on every device. Counted as the screen had it, the document's order is the
 * other device's change, and is taken in.
 *
 * Only there. Where no other device had moved the list, the order sent is this device's own, and
 * differs from the screen's only where the merge places a record its own way: a game added here
 * goes after the games both hold, wherever the screen has it. Counted as the screen had it, that
 * difference read as another device's move when the write came back, and a reorder made on screen
 * meanwhile, being then one of two made apart, lost to the document's. Counted as sent, the
 * screen's order is a change made here, as it is.
 */
export const asShown = (
  changes: LeagueDocChange[],
  known: SeasonSnapshot | null,
  local: SeasonSnapshot,
  remote: SeasonSnapshot
): LeagueDocChange[] => {
  if (!known) return changes;
  let shown: LeagueDoc | null = null;
  const counted = changes.map((change) => {
    const field = change.path[0];
    const moved =
      field === "order"
        ? movedElsewhere(known.matchups, local.matchups, remote.matchups)
        : field === "teamOrder" && movedElsewhere(known.teams, local.teams, remote.teams);
    if (!moved) return change;
    shown ??= seasonToDoc(unsaved(local));
    return { path: change.path, value: field === "order" ? shown.order : shown.teamOrder };
  });
  return counted.some((change, index) => change !== changes[index]) ? counted : changes;
};

/**
 * What the screen, `local`, holds otherwise than this device knew the document to (`known`), and
 * the document as just read, `remote`, holds the same: a change made here and on another device
 * alike. Nothing of it is sent, and it is known from here on all the same.
 */
export const heldAlike = (
  known: SeasonSnapshot,
  local: SeasonSnapshot,
  remote: SeasonSnapshot
): LeagueDocChange[] => {
  const apart = new Set(fieldsChanged(remote, local));
  return changesBetween(known, local).filter((change) => !apart.has(change.path.join("/")));
};

/**
 * `known` with what a write went over (`wroteOver`), but for an order: what this device knows the
 * document to have held of the fields the write set, when the version the write was planned on
 * comes to be laid over the screen. An order is left out because the order the write sent is the
 * merged one, the other device's with it, and the screen's is still to take that in.
 */
export const withOver = (known: SeasonSnapshot, over: readonly LeagueDocChange[]): SeasonSnapshot =>
  withChanges(
    known,
    over.filter((change) => !ORDERS.has(change.path[0] ?? ""))
  );

/**
 * What another device had changed of the fields a write sets: the document the write is planned
 * on, `remote`, against what this device knew of it, `known`, among `changes`. The write goes over
 * these, and they are what the document held before it (`heldOf`).
 */
export const wroteOver = (
  changes: readonly LeagueDocChange[],
  known: SeasonSnapshot,
  remote: SeasonSnapshot
): LeagueDocChange[] => {
  const set = new Set(changes.map((change) => change.path.join("/")));
  return changesBetween(known, remote).filter((change) => set.has(change.path.join("/")));
};

/**
 * The document fields that differ between two seasons, an order counted only where the records
 * both hold are in two orders: one that gained or lost a record is as it was left, as the merge
 * reads it (`mergedOrder`).
 */
const fieldsMoved = (from: SeasonSnapshot, to: SeasonSnapshot): string[] =>
  fieldsChanged(from, to).filter(
    (path) =>
      !ORDERS.has(path) ||
      (path === "order" ? reordered(from.matchups, to.matchups) : reordered(from.teams, to.teams))
  );

/**
 * Those of `changes` this device takes for landed, read off a version of the document past the
 * number they would have landed as, `remote`, and the season on screen, `local`: as much of a
 * write of its own as it may still call its own, over what the document held of those fields
 * before it, `known`. That is what this device knew of the document then, with what the write was
 * planned over where another device had changed a field meanwhile (`wroteOver`).
 *
 * For a write this device sent and never heard the end of (`tried`, in `leagueSync.ts`). Nothing
 * past the write's own number says whether it landed, so each field it changed is read for what
 * the document and the screen hold of it:
 *
 * - the document holds it as the write left it: the write's, landed;
 * - the document holds something else again, neither the write's value nor what it held before
 *   the write, and the screen is still as the write left it: another device has set the field
 *   since. The write is taken to have landed and been replaced: counted as known, the screen's
 *   value is no change made here, and the document's stands. Not counted, the screen's value read
 *   as a change still to send, and a score that had landed unheard went back over the other
 *   device's correction of it, on every device;
 * - the document holds exactly what it held before the write, as if the write had never touched
 *   the field: the write is taken not to have landed there, and the screen's value is a change
 *   still to send. A commit lost on its way leaves exactly this, whatever else has been written
 *   to the document since, and what was typed here must not be dropped on a guess;
 * - the screen holds it otherwise than the write left it: left as it was known, and it is then
 *   another device's change, or this device's still to send, as it would be had the write never
 *   been tried.
 *
 * An order is as another has it where the records both hold are in the same order (`fieldsMoved`):
 * a game another device added since is no reorder. One the document holds as the write left it is
 * counted as the document's own list, not the write's. The write's is whole, and leaves out a game
 * the same write deleted: where the deletion is not held with it, because the document holds the
 * game, the list counted as known put that game last, which no version of the document had, and
 * the document's order then read as moved since. A reorder made after, its commit lost like the
 * deletion's, read by that as landed and replaced, and was dropped.
 *
 * What the third reading costs: a write that did land, unheard, and was then put back on another
 * device to exactly what the field held before (a score just entered cleared there, a rename
 * renamed back), before this device had read the document again, reads the same as one that never
 * landed, and is sent again: the score comes back, and its game with it if that was deleted.
 * Nothing in the document tells the two apart, and a score that comes back can be cleared again,
 * where one dropped may not be remembered (docs/data/cloud-league-and-edits.md, "A write that
 * lands unheard").
 */
export const heldOf = (
  known: SeasonSnapshot,
  changes: readonly LeagueDocChange[],
  remote: SeasonSnapshot,
  local: SeasonSnapshot
): LeagueDocChange[] => {
  const would = withChanges(known, changes);
  const elsewhere = new Set(fieldsMoved(would, remote));
  const here = new Set(fieldsMoved(would, local));
  const since = new Set(fieldsMoved(known, remote));
  let doc: LeagueDoc | null = null;
  return changesBetween(known, would).flatMap((change) => {
    const path = change.path.join("/");
    if (elsewhere.has(path)) return !here.has(path) && since.has(path) ? [change] : [];
    const field = change.path[0];
    if (field !== "order" && field !== "teamOrder") return [change];
    doc ??= seasonToDoc(unsaved(remote));
    return [{ path: change.path, value: doc[field] }];
  });
};

/**
 * Whether `remote`, the version of the document at exactly the number `changes` would have landed
 * as, is that write: it holds every field as the write left it, and was saved at the moment the
 * write says it was. One write lands at each number, so this is sure where `heldOf` is a reading.
 * The moment tells this device's write from another device's that left the same fields the same:
 * two clears of one score, of which only one landed.
 */
export const holdsWrite = (
  remote: SeasonSnapshot,
  changes: readonly LeagueDocChange[]
): boolean => {
  const stamped = changes.some(
    (change) =>
      change.path[0] === "updatedAt" && "value" in change && change.value === remote.updatedAt
  );
  if (!stamped) return false;
  // Field by field of the document itself, not as a season read back: read back, a score the
  // write set for a game the version does not hold is dropped, and would count as held.
  const doc = seasonToDoc(unsaved(remote));
  const records = changes.filter((change) => !STAMPS.has(change.path[0] ?? ""));
  const written = applyChanges(doc as unknown as Record<string, unknown>, records);
  return docChanges(doc, written as unknown as LeagueDoc).length === 0;
};

/** The document fields another device changed between two versions: what the undo guard reads. */
export const fieldsChanged = (from: SeasonSnapshot, to: SeasonSnapshot): string[] =>
  changesBetween(from, to).map((change) => change.path.join("/"));

/** A season to put back, as an undo holds one: the settings only when the step replaced them. */
export type UndoTarget = Omit<SeasonParts, "settings"> & { settings?: Settings };

const keyedList = <T extends { id: string }>(
  field: string,
  current: readonly T[],
  snapshot: readonly T[],
  touched: (path: string) => boolean
): T[] => {
  const byId = new Map(snapshot.map((item) => [item.id, item]));
  const ids = [...new Set([...current.map((item) => item.id), ...byId.keys()])];
  const now = new Map(current.map((item) => [item.id, item]));
  return ids.flatMap((id) => {
    const item = touched(`${field}/${encodeKey(id)}`) ? byId.get(id) : now.get(id);
    return item === undefined ? [] : [item];
  });
};

const keyedRecord = <T>(
  field: string,
  current: Readonly<Record<string, T>>,
  snapshot: Readonly<Record<string, T>>,
  touched: (path: string) => boolean
): Record<string, T> => {
  const out: Record<string, T> = {};
  for (const id of new Set([...Object.keys(current), ...Object.keys(snapshot)])) {
    const item = touched(`${field}/${encodeKey(id)}`) ? snapshot[id] : current[id];
    if (item !== undefined) out[id] = item;
  }
  return out;
};

/** `list` with the records `order` holds first, in its order, and the rest after, as they were. */
const inOrderOf = <T extends { id: string }>(list: readonly T[], order: readonly T[]): T[] => {
  const byId = new Map(list.map((item) => [item.id, item]));
  const first = order.flatMap((item) => {
    const kept = byId.get(item.id);
    return kept === undefined ? [] : [kept];
  });
  const placed = new Set(first.map((item) => item.id));
  return [...first, ...list.filter((item) => !placed.has(item.id))];
};

/**
 * What an undo puts back when the season is shared: the season as the step left it, `snapshot`,
 * except for every record another device has changed since the step (`touched`, by document
 * field), which keeps that device's change. Undoing a deleted game on one device must not also
 * take back a score another device has entered since; that score was never this device's to undo.
 * The merge does it: the records another device changed count as unchanged here, and the rest as
 * changed back to the snapshot, so a score put back brings its game back with it, as any merge does.
 */
export const guardedUndo = (
  snapshot: UndoTarget,
  current: SeasonSnapshot,
  touched: (path: string) => boolean
): SeasonSnapshot => {
  const settings = snapshot.settings ?? current.settings;
  const local: SeasonSnapshot = { ...current, ...snapshot, settings };
  const fields = new Set([...Object.keys(current.settings), ...Object.keys(settings)]);
  const base: SeasonSnapshot = {
    ...current,
    teams: keyedList("teams", current.teams, snapshot.teams, touched),
    matchups: keyedList("matchups", current.matchups, snapshot.matchups, touched),
    logs: keyedRecord("logs", current.logs, snapshot.logs, touched),
    bracketLogs: keyedRecord("bracketLogs", current.bracketLogs, snapshot.bracketLogs, touched),
    settings: Object.fromEntries(
      [...fields].flatMap((field) => {
        const value = (touched(`settings/${field}`)
          ? settings
          : current.settings) as unknown as Record<string, unknown>;
        return value[field] === undefined ? [] : [[field, value[field]]];
      })
    ) as unknown as Settings,
  };
  const merged = mergeSeason(base, local, current, "cloud", { conflicts: 0 });
  // In the order the step left them, as the snapshot has it; what came in since, after.
  return unsaved({
    ...merged,
    teams: inOrderOf(merged.teams, snapshot.teams),
    matchups: inOrderOf(merged.matchups, snapshot.matchups),
  });
};
