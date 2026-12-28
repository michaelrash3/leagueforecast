import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDemoSeason } from "../demoSeason";
import {
  MAX_SHARED_SEASON_BYTES,
  MAX_SHARE_URL_PAYLOAD,
  buildShareUrl,
  buildShortShareUrl,
  decodeRaw,
  decodeSnapshot,
  encodeSnapshot,
  packSnapshot,
  packedShareIn,
  readShareUiStateFromHash,
  readSharedFromHash,
  sharedLinkUnreadable,
  unpackSnapshot,
  type SharedSnapshot,
} from "../share";
import { DEFAULT_SETTINGS, type GameLog, type Matchup, type Settings } from "../types";
import { coerceSettings } from "../validate";

const finalLog = (awayRuns: string, homeRuns: string) => ({
  awayRuns,
  awayHits: "0",
  awayK: "0",
  homeRuns,
  homeHits: "0",
  homeK: "0",
  innings: "6",
  isFinal: true,
});

const snapshot: SharedSnapshot = {
  v: 1,
  teams: [
    { id: "A", name: "Aces" },
    { id: "B", name: "Bears" },
    { id: "C", name: "Comets" },
    { id: "D", name: "Ducks" },
  ],
  matchups: [
    { id: "g1", date: "5/1", away: "A", home: "B" },
    { id: "g2", date: "5/2", away: "C", home: "D" },
    { id: "g3", date: "5/3", away: "A", home: "C" },
    { id: "g4", date: "5/4", away: "B", home: "D" },
  ],
  logs: {
    g1: finalLog("1", "0"),
    g2: finalLog("4", "2"),
    g3: finalLog("3", "5"),
  },
  settings: { ...DEFAULT_SETTINGS },
};

describe("encode / decodeSnapshot", () => {
  it("round-trips an arbitrary snapshot", () => {
    const encoded = encodeSnapshot(snapshot);
    const decoded = decodeSnapshot(encoded);
    expect(decoded).toEqual(snapshot);
  });

  it("uses a compact URL payload and round-trips through the public shape", () => {
    const encoded = encodeSnapshot(snapshot);
    const legacyJson = JSON.stringify(snapshot);
    expect(encoded.length).toBeLessThan(legacyJson.length);
    expect(decodeSnapshot(encoded)).toEqual(snapshot);
  });

  it("decodes legacy v1 payloads", () => {
    const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
    let binary = "";
    bytes.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    const legacy = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(decodeSnapshot(legacy)).toEqual(snapshot);
  });

  it("returns null for garbage", () => {
    expect(decodeSnapshot("not-base64-data!!")).toBeNull();
  });

  it("rejects payloads above max share length", () => {
    const oversized = "a".repeat(MAX_SHARE_URL_PAYLOAD + 1);
    expect(decodeSnapshot(oversized)).toBeNull();
  });
});

describe("a game's box score through a link", () => {
  /*
   * A log goes into a link as a row of values read back by their places, and every value past the
   * seventh that was not there was dropped from the row, so the ones after it moved up a place: a
   * game still being scored, with errors and walks typed, opened with the home errors as the
   * away's, the away walks as the home errors, and so on down, and a final missing only its first
   * error count the same way. Found by a review of #557; the row has been written this way since
   * links were made compact, and a link made before this is as it was read then.
   */
  const base = {
    awayRuns: "3",
    awayHits: "5",
    awayK: "4",
    homeRuns: "2",
    homeHits: "6",
    homeK: "7",
    innings: "4",
  };
  const through = (log: GameLog): GameLog | undefined =>
    decodeSnapshot(
      encodeSnapshot({
        v: 1,
        teams: [
          { id: "A", name: "Aces" },
          { id: "B", name: "Bears" },
        ],
        matchups: [{ id: "g1", date: "5/1", away: "A", home: "B" }],
        logs: { g1: log },
        settings: { ...DEFAULT_SETTINGS },
      })
    )?.logs.g1;

  it.each<[string, GameLog]>([
    [
      "a game still being scored, with errors and walks",
      {
        ...base,
        isFinal: false,
        awayErrors: "1",
        homeErrors: "2",
        awayWalksAllowed: "3",
        homeWalksAllowed: "4",
      },
    ],
    ["a final with no away errors typed", { ...base, isFinal: true, homeErrors: "2" }],
    [
      "a game still being scored with one walk count",
      { ...base, isFinal: false, homeWalksAllowed: "4" },
    ],
    [
      "a final with the walks and not the errors",
      { ...base, isFinal: true, awayWalksAllowed: "3", homeWalksAllowed: "4" },
    ],
    [
      "a final with everything",
      {
        ...base,
        isFinal: true,
        awayErrors: "1",
        homeErrors: "2",
        awayWalksAllowed: "3",
        homeWalksAllowed: "4",
      },
    ],
    ["a final with the seven", { ...base, isFinal: true }],
    ["a game still being scored with the seven", { ...base, isFinal: false }],
  ])("is the one it was for %s", (_name, log) => {
    expect(through(log)).toEqual(log);
  });

  it("is written no longer for a log with nothing missing, and ends at its last value", () => {
    const row = (log: GameLog) => {
      const encoded = encodeSnapshot({
        v: 1,
        teams: [],
        matchups: [],
        logs: { g1: log },
        settings: { ...DEFAULT_SETTINGS },
      });
      return (JSON.parse(decodeRaw(encoded)) as { l: Record<string, unknown[]> }).l.g1;
    };
    expect(row({ ...base, isFinal: false })).toEqual(["3", "5", "4", "2", "6", "7", "4"]);
    expect(row({ ...base, isFinal: true })).toEqual(["3", "5", "4", "2", "6", "7", "4", 1]);
    expect(row({ ...base, isFinal: true, awayErrors: "1" })).toHaveLength(9);
    // A value that is missing before one that is there holds its place.
    expect(row({ ...base, isFinal: false, homeErrors: "2" })).toEqual([
      ...["3", "5", "4", "2", "6", "7", "4"],
      0,
      null,
      "2",
    ]);
  });
});

describe("buildShareUrl + readSharedFromHash", () => {
  it("survives a full URL round-trip and preserves UI context", () => {
    const url = buildShareUrl("https://example.com/?foo=bar#old", snapshot, {
      view: "teamStats",
      teamId: "A",
    });
    expect(url.startsWith("https://example.com/?foo=bar#s=")).toBe(true);
    expect(url).toContain("&view=teamStats&team=A");
    const hash = url.split("#")[1] ?? "";
    const decoded = readSharedFromHash(`#${hash}`);
    expect(decoded).toEqual(snapshot);
    expect(readShareUiStateFromHash(`#${hash}`)).toEqual({ view: "teamStats", teamId: "A" });
  });

  it("returns null when no payload in hash", () => {
    expect(readSharedFromHash("")).toBeNull();
    expect(readSharedFromHash("#foo=bar")).toBeNull();
    expect(readShareUiStateFromHash("#view=not-real&team=A")).toEqual({ teamId: "A" });
  });

  /*
   * A link is a few thousand characters, and a messaging app cuts long ones short. What is left
   * reads as no season, and so did an address with no link in it: the app could not say why it
   * had opened empty.
   */
  it("tells a link that cannot be read from an address with none", () => {
    const hash = `#${buildShareUrl("https://example.com/", snapshot).split("#")[1] ?? ""}`;
    expect(sharedLinkUnreadable(hash)).toBe(false);
    // Cut short, as one sent in a text message is.
    const cut = hash.slice(0, Math.floor(hash.length / 2));
    expect(readSharedFromHash(cut)).toBeNull();
    expect(sharedLinkUnreadable(cut)).toBe(true);
    expect(sharedLinkUnreadable("#s=not-a-season")).toBe(true);
    // No link at all is not a broken one.
    expect(sharedLinkUnreadable("")).toBe(false);
    expect(sharedLinkUnreadable("#view=teamStats")).toBe(false);
    expect(sharedLinkUnreadable("#s=")).toBe(false);
  });

  it("throws when share payload is too large", () => {
    const largeSnapshot: SharedSnapshot = {
      ...snapshot,
      teams: Array.from({ length: 1000 }, (_, i) => ({ id: `T${i}`, name: `Team ${i}` })),
    };
    expect(() => buildShareUrl("https://example.com", largeSnapshot)).toThrow();
  });
});

it("round-trips player-pitch fields and pitch mode", () => {
  const playerSnapshot: SharedSnapshot = {
    ...snapshot,
    logs: {
      g1: {
        ...snapshot.logs.g1!,
        awayErrors: "2",
        homeErrors: "1",
        awayWalksAllowed: "4",
        homeWalksAllowed: "3",
      },
    },
    settings: { ...DEFAULT_SETTINGS, pitchMode: "player" },
  };

  expect(decodeSnapshot(encodeSnapshot(playerSnapshot))).toEqual(playerSnapshot);
});

/*
 * A link as the writer made it on 16 December 2026, the day before links were packed: the
 * snapshot above, shared from Team Stats with the Aces' panel open. Links like it are in text
 * threads and are opened for as long as the season is talked about, so this one is kept as it was
 * written and has to open to the same season however links are written after.
 */
const LINK_OF_16_DECEMBER_2026 =
  "https://example.com/#s=eyJ2IjoyLCJ0IjpbWyJBIiwiQWNlcyJdLFsiQiIsIkJlYXJzIl0sWyJDIiwiQ29tZXRzIl0sWyJEIiwiRHVja3MiXV0sIm0iOltbImcxIiwiNS8xIiwiQSIsIkIiXSxbImcyIiwiNS8yIiwiQyIsIkQiXSxbImczIiwiNS8zIiwiQSIsIkMiXSxbImc0IiwiNS80IiwiQiIsIkQiXV0sImwiOnsiZzEiOlsiMSIsIjAiLCIwIiwiMCIsIjAiLCIwIiwiNiIsMV0sImcyIjpbIjQiLCIwIiwiMCIsIjIiLCIwIiwiMCIsIjYiLDFdLCJnMyI6WyIzIiwiMCIsIjAiLCI1IiwiMCIsIjAiLCI2IiwxXX0sInMiOnsiZ29sZEN1dG9mZiI6NywicG9zdHNlYXNvbkZvcm1hdCI6ImN1dCIsInNlYXNvbkxhYmVsIjoiQ3VycmVudCBTZWFzb24iLCJyZWd1bGFyU2Vhc29uR2FtZXNQZXJUZWFtIjowLCJkZWZhdWx0R2FtZUlubmluZ3MiOjYsIndpblBvaW50cyI6MSwidGllUG9pbnRzIjowLjUsInJ1bkRpZmZUaWVicmVha2VyIjp0cnVlLCJ0aWVicmVha2VyT3JkZXIiOlsiaGVhZFRvSGVhZCIsInJ1bkRpZmZlcmVudGlhbCIsInJ1bnNBZ2FpbnN0IiwicnVuc0ZvciJdLCJtYXhTY29yZUNhcCI6MzUsIm1heFJ1bkRpZmZlcmVudGlhbCI6OCwiYXV0b1J1bkRpZmZDYXAiOmZhbHNlLCJ1c2VTY291dFJlc3VsdHMiOnRydWUsIm1vZGVsQWdncmVzc2lvbiI6IkJhbGFuY2VkIiwicGl0Y2hNb2RlIjoicGxheWVyIiwic2NvcmVEZXRhaWwiOiJydW5zIiwidHJhY2tFcnJvcnMiOnRydWUsInJlY2FwR3JvdXBpbmciOiJkYXRlIn19&view=teamStats&team=A";

/** The settings that link carries, as they stood that day; one added since is not among them. */
const SETTINGS_OF_16_DECEMBER_2026: Partial<Settings> = {
  goldCutoff: 7,
  postseasonFormat: "cut",
  seasonLabel: "Current Season",
  regularSeasonGamesPerTeam: 0,
  defaultGameInnings: 6,
  winPoints: 1,
  tiePoints: 0.5,
  runDiffTiebreaker: true,
  tiebreakerOrder: ["headToHead", "runDifferential", "runsAgainst", "runsFor"],
  maxScoreCap: 35,
  maxRunDifferential: 8,
  autoRunDiffCap: false,
  useScoutResults: true,
  modelAggression: "Balanced",
  pitchMode: "player",
  scoreDetail: "runs",
  trackErrors: true,
  recapGrouping: "date",
};

const hashOf = (url: string) => `#${url.split("#")[1] ?? ""}`;

/**
 * Ten teams playing each other in turn, every game final with its full box score, and the ids a
 * CSV import gives its games (`scheduleCsvImport.ts`): the season the lengths in `share.ts` were
 * measured on. Scores are spread by arithmetic rather than drawn, so the season is the same each
 * run.
 */
const seasonOf = (games: number): SharedSnapshot => {
  const teams = [
    "Northside Knockouts",
    "River City Rockets",
    "Metro Mashers",
    "Lakeside Legends",
    "Capital Crushers",
    "East End Eagles",
    "Westfield Whales",
    "Southtown Sluggers",
    "Hilltop Hawks",
    "Bayview Bombers",
  ].map((name) => ({
    id: name
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .slice(0, 4),
    name,
  }));
  const matchups: Matchup[] = [];
  const logs: Record<string, GameLog> = {};
  for (let n = 0, turn = 0; n < games; turn += 1) {
    const a = Math.floor(turn / 10) % 10;
    const h = turn % 10;
    const away = teams[a];
    const home = teams[h];
    if (!away || !home || a === h) continue;
    const id = `game_1765432109876_k3x9qa_${n}`;
    matchups.push({
      id,
      date: `${4 + (Math.floor(n / 40) % 3)}/${1 + (n % 28)}`,
      away: away.id,
      home: home.id,
    });
    const awayRuns = (n * 7 + a) % 13;
    const homeRuns = (n * 5 + h * 3) % 11;
    logs[id] = {
      awayRuns: String(awayRuns),
      awayHits: String(awayRuns + (n % 6)),
      awayK: String((n + a) % 9),
      homeRuns: String(homeRuns === awayRuns ? homeRuns + 1 : homeRuns),
      homeHits: String(homeRuns + (n % 5)),
      homeK: String((n + h) % 8),
      innings: "6",
      isFinal: true,
      awayErrors: String(n % 4),
      homeErrors: String((n + 1) % 3),
      awayWalksAllowed: String((n * 3) % 7),
      homeWalksAllowed: String((n * 2) % 6),
    };
    n += 1;
  }
  return {
    v: 1,
    teams,
    matchups,
    logs,
    settings: { ...DEFAULT_SETTINGS, seasonLabel: "Spring 2026 10U", scoreDetail: "full" },
  };
};

/** The demo as loaded on 3 May 2026, the day its dates are the spring they always were. */
const demoSeason = (): SharedSnapshot => ({ v: 1, ...buildDemoSeason("2026-05-03") });

/** A zlib stream of `text`, as a packed payload: what a link could be made to carry by hand. */
const packedOf = async (text: string) => {
  const stream = new CompressionStream("deflate");
  const writer = stream.writable.getWriter();
  void writer.write(new TextEncoder().encode(text)).then(() => writer.close());
  const reader = stream.readable.getReader();
  let binary = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    value.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
  }
  return `z1.${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
};

describe("a link written before links were packed", () => {
  it("opens to the season it was made from, with its tab and team", () => {
    const hash = hashOf(LINK_OF_16_DECEMBER_2026);
    expect(readSharedFromHash(hash)).toEqual({
      v: 1,
      teams: snapshot.teams,
      matchups: snapshot.matchups,
      logs: snapshot.logs,
      // Read through the reader's own coercion, so a setting added since comes with its default.
      settings: coerceSettings(SETTINGS_OF_16_DECEMBER_2026),
    });
    expect(readShareUiStateFromHash(hash)).toEqual({ view: "teamStats", teamId: "A" });
    expect(sharedLinkUnreadable(hash)).toBe(false);
    expect(packedShareIn(hash)).toBeNull();
  });

  // The settings are written as they are held, so with that day's the link is that day's.
  it("is still what the plain writer makes, character for character", () => {
    expect(
      buildShareUrl(
        "https://example.com/",
        { ...snapshot, settings: SETTINGS_OF_16_DECEMBER_2026 as Settings },
        { view: "teamStats", teamId: "A" }
      )
    ).toBe(LINK_OF_16_DECEMBER_2026);
  });
});

describe("a packed link", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is marked, and opens to the season the plain link opens to", async () => {
    const url = await buildShortShareUrl("https://example.com/?foo=bar#old", snapshot, {
      view: "teamStats",
      teamId: "A",
    });
    expect(url.startsWith("https://example.com/?foo=bar#s=z1.")).toBe(true);
    expect(url).toContain("&view=teamStats&team=A");
    const hash = hashOf(url);
    const payload = packedShareIn(hash);
    expect(payload).not.toBeNull();
    const opened = await unpackSnapshot(payload ?? "");
    expect(opened).toEqual(snapshot);
    expect(opened).toEqual(decodeSnapshot(encodeSnapshot(snapshot)));
    expect(readShareUiStateFromHash(hash)).toEqual({ view: "teamStats", teamId: "A" });
  });

  // Neither is known until the browser has unpacked it, and "unreadable" said early would put up
  // the broken-link message for every packed link.
  it("is neither a season nor unreadable until it has been unpacked", async () => {
    const hash = hashOf(await buildShortShareUrl("https://example.com/", snapshot));
    expect(readSharedFromHash(hash)).toBeNull();
    expect(sharedLinkUnreadable(hash)).toBe(false);
    expect(sharedLinkUnreadable(hash.slice(0, 40))).toBe(false);
  });

  it.each([
    ["four teams and four games", () => snapshot],
    ["the demo season", demoSeason],
    ["ninety games with full box scores", () => seasonOf(90)],
  ])("opens to what the plain payload does: %s", async (_name, season) => {
    const opened = await unpackSnapshot((await packSnapshot(season())) ?? "");
    const plain = encodeSnapshot(season());
    // `decodeSnapshot` holds a payload to a link's length, and ninety games plain are past it;
    // that season is written the way the reader gives one back, so it is its own answer.
    expect(opened).toEqual(
      plain.length <= MAX_SHARE_URL_PAYLOAD ? decodeSnapshot(plain) : season()
    );
  });

  /*
   * The point of packing. Measured 17 December 2026 in Node 24: 980 characters against 549,
   * 3,871 against 1,214, and 17,031 against 3,233. The bounds below leave room for another
   * compressor's choices; the exact lengths are the browser's. The demo's were taken again on
   * 28 December 2026 at 3,898 against 1,217: its ten games still to be scored each carry a blank
   * box score, and each now holds the place of its "not final" (`compactLog`).
   */
  it("is well under the plain link's length, and never over it", async () => {
    const lengths = async (season: SharedSnapshot) =>
      [encodeSnapshot(season).length, (await packSnapshot(season))?.length ?? 0] as const;
    const [smallPlain, smallPacked] = await lengths(snapshot);
    expect(smallPlain).toBe(980);
    expect(smallPacked).toBeGreaterThan(0);
    expect(smallPacked).toBeLessThan(650);
    const [demoPlain, demoPacked] = await lengths(demoSeason());
    expect(demoPlain).toBe(3898);
    expect(demoPacked).toBeLessThan(1450);
    const [bigPlain, bigPacked] = await lengths(seasonOf(90));
    expect(bigPlain).toBe(17031);
    expect(bigPacked).toBeLessThan(3800);
  });

  it("carries a season the plain link was too long for", async () => {
    const season = seasonOf(90);
    // Plain, a season of this kind fitted a link at 33 games and no longer at 34.
    expect([33, 34].map((games) => encodeSnapshot(seasonOf(games)).length)).toEqual([6866, 7044]);
    expect(() => buildShareUrl("https://example.com/", season)).toThrow();
    const url = await buildShortShareUrl("https://example.com/", season);
    expect(await unpackSnapshot(packedShareIn(hashOf(url)) ?? "")).toEqual(season);
  });

  /*
   * A messaging app cuts a long link wherever it likes. Cut at every length it could be, the
   * payload must open to nothing rather than to the games that came through.
   */
  it("cut short at any length opens to nothing", async () => {
    const payload = (await packSnapshot(snapshot)) ?? "";
    expect(payload.length).toBeGreaterThan(100);
    for (let length = 0; length < payload.length; length += 1)
      expect(await unpackSnapshot(payload.slice(0, length)), `cut to ${length}`).toBeNull();
    expect(await unpackSnapshot(payload)).toEqual(snapshot);
  });

  /*
   * And one with a character changed on the way: the zlib checksum is why this is "deflate" and
   * not "deflate-raw". A changed character either leaves the bytes as they were (the spare bits
   * of the last one) or is refused; it never opens as a season with a different score in it.
   */
  it("with one character changed opens to nothing, or to the season unchanged", async () => {
    const payload = (await packSnapshot(snapshot)) ?? "";
    let refused = 0;
    for (let at = 3; at < payload.length; at += 1) {
      const other = payload[at] === "A" ? "B" : "A";
      const changed = payload.slice(0, at) + other + payload.slice(at + 1);
      const opened = await unpackSnapshot(changed);
      if (opened === null) refused += 1;
      else expect(opened, `changed at ${at}`).toEqual(snapshot);
    }
    expect(refused).toBeGreaterThan(payload.length - 10);
  });

  it("with more after its end opens to nothing", async () => {
    const payload = (await packSnapshot(snapshot)) ?? "";
    expect(await unpackSnapshot(`${payload}AAAA`)).toBeNull();
  });

  /*
   * Deflate expands a thousandfold, so a link could be written by hand to ask for megabytes.
   * JSON allows blank space after a value, which is how this one is a season in every other way:
   * the same season with a little padding opens, and past the cap it does not.
   */
  it("that unpacks to more than a season holds is refused", async () => {
    const json = JSON.stringify({ v: 2, t: [["A", "Aces"]], m: [], l: {}, s: {} });
    const padded = await packedOf(json + " ".repeat(1000));
    expect((await unpackSnapshot(padded))?.teams).toEqual([{ id: "A", name: "Aces" }]);
    const bomb = await packedOf(json + " ".repeat(MAX_SHARED_SEASON_BYTES));
    expect(bomb.length).toBeLessThan(MAX_SHARE_URL_PAYLOAD);
    expect(await unpackSnapshot(bomb)).toBeNull();
  });

  it("that is not a season opens to nothing", async () => {
    expect(await unpackSnapshot(await packedOf("[1,2,3]"))).toBeNull();
    expect(await unpackSnapshot(await packedOf("not json"))).toBeNull();
    expect(await unpackSnapshot(await packedOf(JSON.stringify({ v: 3 })))).toBeNull();
    expect(await unpackSnapshot("z1.")).toBeNull();
    expect(await unpackSnapshot("z1.!!!!")).toBeNull();
    // A plain payload is not a packed one, and is not read as one.
    expect(await unpackSnapshot(encodeSnapshot(snapshot))).toBeNull();
    expect(await unpackSnapshot(`z1.${"A".repeat(MAX_SHARE_URL_PAYLOAD)}`)).toBeNull();
  });

  /** Names nothing can squeeze: drawn, from a fixed start, so they are the same each run. */
  const unpackable = (teams: number): SharedSnapshot => {
    let state = 12345;
    const name = () => {
      let out = "";
      for (let i = 0; i < 14; i += 1) {
        state = (state * 1103515245 + 12345) % 2147483648;
        out += (state % 36).toString(36);
      }
      return out;
    };
    return {
      ...snapshot,
      teams: Array.from({ length: teams }, (_, i) => ({ id: `T${i}`, name: name() })),
    };
  };

  it("is refused, as the plain link is, for a season too large even packed", async () => {
    await expect(buildShortShareUrl("https://example.com", unpackable(2000))).rejects.toThrow(
      "too large"
    );
  });

  // The writer packs no more than the reader will unpack, so a link it makes always opens.
  it("is not made for a season past what the reader takes", async () => {
    const season = unpackable(20000);
    expect(JSON.stringify(season).length).toBeGreaterThan(MAX_SHARED_SEASON_BYTES);
    expect(await packSnapshot(season)).toBeNull();
  });

  it("gives way to the plain link where the browser cannot pack, and opens to nothing where it cannot unpack", async () => {
    const packed = (await packSnapshot(snapshot)) ?? "";
    vi.stubGlobal("CompressionStream", undefined);
    vi.stubGlobal("DecompressionStream", undefined);
    expect(await packSnapshot(snapshot)).toBeNull();
    expect(await buildShortShareUrl("https://example.com/", snapshot, { view: "games" })).toBe(
      buildShareUrl("https://example.com/", snapshot, { view: "games" })
    );
    expect(await unpackSnapshot(packed)).toBeNull();
  });

  // Where packing gains nothing, the link is the plain one: it is never the longer of the two.
  it("is the plain link where packing would not shorten it", async () => {
    vi.stubGlobal(
      "CompressionStream",
      class {
        readable: ReadableStream<Uint8Array>;
        writable: WritableStream<Uint8Array>;
        constructor() {
          // A compressor that squeezes nothing: with its mark, the payload is three longer.
          const grow = new TransformStream<Uint8Array, Uint8Array>();
          this.readable = grow.readable;
          this.writable = grow.writable;
        }
      }
    );
    expect(await buildShortShareUrl("https://example.com/", snapshot)).toBe(
      buildShareUrl("https://example.com/", snapshot)
    );
  });
});
