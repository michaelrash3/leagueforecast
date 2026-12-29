import type { SeasonSnapshot } from "../storage";
import { docToSeason, isRecord, seasonToDoc, type LeagueDocChange } from "./leagueDocs";

/**
 * What this device knows of each season's document, kept between visits.
 *
 * - **The base**: the version it last took in, and the write that version is at. It is what tells a
 *   change made here from one made elsewhere when the page opens again. Without it, a game another
 *   device deleted while this one was closed would look like a game this device has and the cloud
 *   lacks, and be written back: every device would get it again.
 * - **Its own writes since**, each with the write number it landed as: a version heard later at or
 *   past that number holds the write, one before it does not, so a write of this device's is never
 *   taken for another device's change, nor a value changed back to what it was for no change.
 *
 * - **The writes it tried and never heard the end of**, each with the number it would have landed
 *   as: the page closed with one on its way, or its answer was lost. Whether one landed is read off
 *   the first version of the document read after: for sure from the version of its own number
 *   (`holdsWrite`), and as well as can be from a later one (`heldOf`). Kept before the write goes,
 *   since afterwards may be too late, and absent from a base an earlier build kept.
 *
 * Kept per season, as its document, and read back through the same checks, so a damaged one is
 * simply not there.
 */
export type Landed = { rev: number; changes: LeagueDocChange[] };

/**
 * A write tried: as it was sent, which is what the version of its number is known by, and, where
 * that differs, as this device counts it once landed (`own`: an order as the screen had it, where
 * another device had moved the list, `asShown` in `leagueLive.ts`). It is dropped once the version
 * the write was planned on has been taken in (`takeIn`), and a note kept before there was an `own`
 * reads as one without.
 *
 * And what the document held, as the write was planned, of the fields it set, where that was not
 * what this device knew of them (`over`, `wroteOver` in `leagueLive.ts`): another device's change
 * the write went over. It is what tells, from a later version, a field the write never reached
 * from one changed since.
 */
export type Tried = Landed & { own?: LeagueDocChange[]; over?: LeagueDocChange[] };

export type Known = { season: SeasonSnapshot; rev: number; landed: Landed[]; tried?: Tried[] };

export type BaseKeeper = {
  read: (docId: string) => Known | null;
  write: (docId: string, known: Known) => void;
  remove: (docId: string) => void;
};

const keyOf = (docId: string): string => `lf_league_base_${docId}_v1`;

const changesOf = (raw: unknown): LeagueDocChange[] | null => {
  if (!Array.isArray(raw)) return null;
  const changes: LeagueDocChange[] = [];
  for (const change of raw) {
    if (
      !isRecord(change) ||
      !Array.isArray(change.path) ||
      !change.path.every((part): part is string => typeof part === "string")
    )
      return null;
    changes.push(
      change.remove === true
        ? { path: change.path, remove: true }
        : { path: change.path, value: change.value }
    );
  }
  return changes;
};

const landedOf = (raw: unknown): Tried[] | null => {
  if (!Array.isArray(raw)) return null;
  const out: Tried[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.rev !== "number") return null;
    const changes = changesOf(item.changes);
    const own = item.own === undefined ? undefined : changesOf(item.own);
    const over = item.over === undefined ? undefined : changesOf(item.over);
    if (!changes || own === null || over === null) return null;
    out.push({ rev: item.rev, changes, ...(own ? { own } : {}), ...(over ? { over } : {}) });
  }
  return out;
};

/** The bases in this browser's storage, cleared with the rest of the app's keys by a reset. */
export const storedBases: BaseKeeper = {
  read: (docId) => {
    try {
      const raw = localStorage.getItem(keyOf(docId));
      if (raw === null) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) return null;
      const read = docToSeason(parsed.doc, docId);
      const landed = landedOf(parsed.landed);
      const tried = parsed.tried === undefined ? [] : landedOf(parsed.tried);
      if (!read.ok || !landed || !tried) return null;
      // The copy's season, taken as the base at a first meeting (`meetSeasons`): before any of
      // the document's writes, at a number no document itself is at.
      return {
        season: read.season,
        rev: parsed.fromCopy === true ? 0 : read.rev,
        landed,
        ...(tried.length > 0 ? { tried } : {}),
      };
    } catch {
      return null;
    }
  },
  write: (docId, known) => {
    try {
      localStorage.setItem(
        keyOf(docId),
        JSON.stringify({
          doc: seasonToDoc(known.season, Math.max(known.rev, 1)),
          ...(known.rev === 0 ? { fromCopy: true } : {}),
          landed: known.landed,
          ...(known.tried && known.tried.length > 0 ? { tried: known.tried } : {}),
        })
      );
    } catch {
      /*
       * Storage full. The base kept before goes too, so the next visit meets the cloud without one
       * and keeps everything either side holds, which loses nothing. Left, it was older than the
       * season storage had just taken, and a score corrected on another device since read as one
       * changed back here, and was changed back in the cloud.
       */
      storedBases.remove(docId);
    }
  },
  remove: (docId) => {
    try {
      localStorage.removeItem(keyOf(docId));
    } catch {
      // Nothing more to do: a base whose season is gone is never read for a season made since,
      // whose creation time differs (`leagueSync.ts`).
    }
  },
};
