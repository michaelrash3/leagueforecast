import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SeasonSnapshot } from "../../storage";
import { DEFAULT_SETTINGS } from "../../types";
import { storedBases, type Known } from "../leagueBase";
import { seasonDocId, seasonToDoc, type LeagueDocChange } from "../leagueDocs";

/*
 * What this device knows of each season's document, as this browser's storage keeps it: read back
 * through the document's own checks, a base the copy gave at a first meeting at write 0 included,
 * which no document is at (1.6e).
 */

const SEASON: SeasonSnapshot = {
  id: "fall",
  name: "Fall",
  createdAt: "2027-01-04T00:00:00.000Z",
  teams: [
    { id: "A", name: "Club A" },
    { id: "B", name: "Club B" },
  ],
  matchups: [{ id: "g1", date: "4/3", away: "A", home: "B" }],
  logs: {},
  bracketLogs: {},
  settings: { ...DEFAULT_SETTINGS, seasonLabel: "Fall" },
};
const DOC_ID = seasonDocId("fall");
const LANDED = [{ rev: 1, changes: [{ path: ["name"], value: "Fall ball" }] }];

beforeEach(() => window.localStorage.clear());

describe("the bases this browser keeps", () => {
  it("reads back a base at the write it was kept at, with its landed writes", () => {
    storedBases.write(DOC_ID, { season: SEASON, rev: 3, landed: LANDED });
    expect(storedBases.read(DOC_ID)).toEqual({ season: SEASON, rev: 3, landed: LANDED });
  });

  it("reads back the copy's base of a first meeting at write 0, before any of the document's", () => {
    storedBases.write(DOC_ID, { season: SEASON, rev: 0, landed: LANDED });
    expect(storedBases.read(DOC_ID)).toEqual({ season: SEASON, rev: 0, landed: LANDED });
    // Once it moves on to a write of the document's, it is that write's again.
    storedBases.write(DOC_ID, { season: SEASON, rev: 2, landed: [] });
    expect(storedBases.read(DOC_ID)).toEqual({ season: SEASON, rev: 2, landed: [] });
  });

  it("reads a base an earlier version kept, which says nothing of the copy, at its write", () => {
    window.localStorage.setItem(
      `lf_league_base_${DOC_ID}_v1`,
      JSON.stringify({ doc: seasonToDoc(SEASON, 5), landed: [] })
    );
    expect(storedBases.read(DOC_ID)?.rev).toBe(5);
  });

  it("reads the writes tried as the build before kept them, and as this one does", () => {
    const sent: LeagueDocChange[] = [
      { path: ["matchups", "g2"], value: { id: "g2", date: "4/3", away: "B", home: "A" } },
      { path: ["order"], value: ["g1", "g2"] },
      { path: ["logs", "g1"], remove: true },
      { path: ["rev"], value: 4 },
    ];
    // As 8af53e2 kept a note: the number the write would land as, and the write.
    window.localStorage.setItem(
      `lf_league_base_${DOC_ID}_v1`,
      JSON.stringify({
        doc: seasonToDoc(SEASON, 3),
        landed: LANDED,
        tried: [{ rev: 4, changes: sent }],
      })
    );
    expect(storedBases.read(DOC_ID)).toEqual({
      season: SEASON,
      rev: 3,
      landed: LANDED,
      tried: [{ rev: 4, changes: sent }],
    });
    // And with the write as this device counts it, where an order was shown otherwise.
    const own: LeagueDocChange[] = sent.map((change) =>
      change.path[0] === "order" ? { path: ["order"], value: ["g2", "g1"] } : change
    );
    const known: Known = {
      season: SEASON,
      rev: 3,
      landed: LANDED,
      tried: [{ rev: 4, changes: sent, own }],
    };
    storedBases.write(DOC_ID, known);
    expect(storedBases.read(DOC_ID)).toEqual(known);
  });

  it("has no base where a note of a write tried is not one", () => {
    const note = { rev: 4, changes: [{ path: ["rev"], value: 4 }] };
    const kept = (tried: unknown) =>
      window.localStorage.setItem(
        `lf_league_base_${DOC_ID}_v1`,
        JSON.stringify({ doc: seasonToDoc(SEASON, 3), landed: [], tried })
      );
    kept([note]);
    expect(storedBases.read(DOC_ID)?.tried).toEqual([note]);
    kept([{ ...note, own: "the order" }]);
    expect(storedBases.read(DOC_ID)).toBeNull();
    kept([{ ...note, own: [{ path: "order" }] }]);
    expect(storedBases.read(DOC_ID)).toBeNull();
  });

  it("keeps none rather than the one before when a base will not fit", () => {
    storedBases.write(DOC_ID, { season: SEASON, rev: 3, landed: [] });
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    storedBases.write(DOC_ID, { season: SEASON, rev: 4, landed: LANDED });
    full.mockRestore();
    // The base at write 3 is older than the season storage holds by now, and read as this
    // device's knowledge it would take another device's change since for one undone here.
    expect(storedBases.read(DOC_ID)).toBeNull();
  });
});
