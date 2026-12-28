import type { ActiveShareView, GameLog, Matchup, Settings, TeamBase } from "./types";
import { coerceLogs, coerceMatchups, coerceSettings, coerceTeams, isRecord } from "./validate";

export type SharedSnapshot = {
  v: 1;
  teams: TeamBase[];
  matchups: Matchup[];
  logs: Record<string, GameLog>;
  settings: Settings;
};
export type ShareUiState = { view?: ActiveShareView; teamId?: string };
export const MAX_SHARE_URL_PAYLOAD = 7000;

/**
 * What marks a packed payload: the season's compact JSON, deflated, in URL-safe base64.
 *
 * A plain payload is URL-safe base64 from its first character, and a full stop is not in that
 * alphabet, so no link written before 17 December 2026 can begin this way and no packed one can be
 * taken for plain. It rides the same `s=` as a plain payload so that a copy of the app from before
 * that day, still held by a service worker, says the link could not be read rather than opening as
 * though no link had been followed.
 */
const PACKED_PREFIX = "z1.";

/**
 * The most a packed link may unpack to, in bytes of JSON. Deflate can expand a thousandfold, so the
 * 7,000 characters a link is allowed could ask for five megabytes; a season that fits a link is
 * nowhere near this (the 90-game season measured below is 12,773 bytes, the 245-game one that is
 * the most a link holds 33,781), and the writer refuses to pack more than the reader will take.
 */
export const MAX_SHARED_SEASON_BYTES = 262_144;

/**
 * Id and name only. A pool pick (`TeamBase.scoutTeamId`) is an id minted in the browser that
 * made it, so in the browser opening the link it would point at another club or at nothing.
 */
type CompactTeam = [id: string, name: string];
type CompactMatchup = [id: string, date: string, away: string, home: string];
/*
 * A log as a row read back by place. The seven every log has, then the five it may not: the row
 * ends at the last of those that is there, and one missing before it holds its place, as null, or
 * as 0 for a game not final, which is the shorter to write and is in every game being scored.
 * Every missing one used to be dropped wherever it stood, which moved the rest up a place: a game
 * still being scored with its errors and walks typed opened with the home errors as the away's and
 * each count after it one place early, and a final with no away errors the same way. Links made
 * before that was put right read as they were read then, the scrambled ones included, since the
 * row does not say which places it lost.
 */
type CompactGameLog = [
  awayRuns: string,
  awayHits: string,
  awayK: string,
  homeRuns: string,
  homeHits: string,
  homeK: string,
  innings: string,
  isFinal?: 1 | 0,
  awayErrors?: string | null,
  homeErrors?: string | null,
  awayWalksAllowed?: string | null,
  homeWalksAllowed?: string | null,
];

/** The row of a log (`CompactGameLog`): its last places dropped while empty, none before them. */
const compactLog = (log: GameLog): CompactGameLog => {
  const optional = [
    log.isFinal ? 1 : null,
    log.awayErrors ?? null,
    log.homeErrors ?? null,
    log.awayWalksAllowed ?? null,
    log.homeWalksAllowed ?? null,
  ];
  while (optional.length > 0 && optional[optional.length - 1] === null) optional.pop();
  if (optional.length > 0 && optional[0] === null) optional[0] = 0;
  return [
    log.awayRuns,
    log.awayHits,
    log.awayK,
    log.homeRuns,
    log.homeHits,
    log.homeK,
    log.innings,
    ...optional,
  ] as CompactGameLog;
};
type CompactSnapshot = {
  v: 2;
  t: CompactTeam[];
  m: CompactMatchup[];
  l: Record<string, CompactGameLog>;
  s: Settings;
};

const SHARE_VIEWS = new Set<ActiveShareView>([
  "dashboard",
  "power",
  "standings",
  "teamStats",
  "games",
  "model",
  "quality",
  "settings",
]);

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
};
const base64ToBytes = (base64: string) => {
  const binary = atob(base64);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};
const bytesToUrlBase64 = (bytes: Uint8Array) =>
  bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const urlBase64ToBytes = (encoded: string) => {
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return base64ToBytes(padded + "=".repeat(padLen));
};
/** Text as URL-safe base64, for the part of a link after `#`. */
export const encodeRaw = (value: string) => bytesToUrlBase64(new TextEncoder().encode(value));
/** The text `encodeRaw` made, back. */
export const decodeRaw = (encoded: string) => new TextDecoder().decode(urlBase64ToBytes(encoded));

const compactSnapshot = (snapshot: SharedSnapshot): CompactSnapshot => ({
  v: 2,
  t: snapshot.teams.map((team) => [team.id, team.name]),
  m: snapshot.matchups.map((matchup) => [matchup.id, matchup.date, matchup.away, matchup.home]),
  l: Object.fromEntries(Object.entries(snapshot.logs).map(([id, log]) => [id, compactLog(log)])),
  s: snapshot.settings,
});

const expandCompactSnapshot = (parsed: CompactSnapshot): SharedSnapshot | null => {
  if (!Array.isArray(parsed.t) || !Array.isArray(parsed.m) || !isRecord(parsed.l)) return null;
  const teams = parsed.t.map((team) => ({
    id: String(team[0] ?? ""),
    name: String(team[1] ?? ""),
  }));
  const matchups = parsed.m.map((matchup) => ({
    id: String(matchup[0] ?? ""),
    date: String(matchup[1] ?? ""),
    away: String(matchup[2] ?? ""),
    home: String(matchup[3] ?? ""),
  }));
  const logs = Object.fromEntries(
    Object.entries(parsed.l).map(([id, value]) => {
      const log = Array.isArray(value) ? value : [];
      const expanded: GameLog = {
        awayRuns: String(log[0] ?? ""),
        awayHits: String(log[1] ?? ""),
        awayK: String(log[2] ?? ""),
        homeRuns: String(log[3] ?? ""),
        homeHits: String(log[4] ?? ""),
        homeK: String(log[5] ?? ""),
        innings: String(log[6] ?? "6"),
        isFinal: log[7] === 1,
      };
      // A place held empty (null) is a value the log did not have, not an empty one.
      if (log[8] != null) expanded.awayErrors = String(log[8]);
      if (log[9] != null) expanded.homeErrors = String(log[9]);
      if (log[10] != null) expanded.awayWalksAllowed = String(log[10]);
      if (log[11] != null) expanded.homeWalksAllowed = String(log[11]);
      return [id, expanded];
    })
  );
  const settings = coerceSettings(parsed.s);
  const coercedTeams = coerceTeams(teams);
  const coercedMatchups = coerceMatchups(matchups, coercedTeams);
  return {
    v: 1,
    teams: coercedTeams,
    matchups: coercedMatchups,
    logs: coerceLogs(logs, coercedMatchups),
    settings,
  };
};

export const encodeSnapshot = (snapshot: SharedSnapshot): string =>
  encodeRaw(JSON.stringify(compactSnapshot(snapshot)));

/** The season a payload's JSON holds, in either shape a link has carried, or null. */
const snapshotFromJson = (json: string): SharedSnapshot | null => {
  const parsed = JSON.parse(json) as unknown;
  if (!isRecord(parsed)) return null;
  if (parsed.v === 2) return expandCompactSnapshot(parsed as CompactSnapshot);
  if (parsed.v !== 1) return null;
  if (!Array.isArray(parsed.teams) || !Array.isArray(parsed.matchups) || !isRecord(parsed.logs))
    return null;
  const settings = coerceSettings(parsed.settings);
  const teams = coerceTeams(parsed.teams);
  const matchups = coerceMatchups(parsed.matchups, teams);
  const logs = coerceLogs(parsed.logs, matchups);
  return { v: 1, teams, matchups, logs, settings };
};

/** A plain payload's season: the one every link carried before 17 December 2026. */
export const decodeSnapshot = (encoded: string): SharedSnapshot | null => {
  try {
    if (!encoded || encoded.length > MAX_SHARE_URL_PAYLOAD) return null;
    return snapshotFromJson(decodeRaw(encoded));
  } catch {
    return null;
  }
};

/**
 * Bytes through one of the platform's compression streams, refused past `cap` bytes out.
 *
 * The input is written without waiting on it: a stream that has filled holds a write until it is
 * read, which is the loop below. A stream that cannot finish (cut short, a byte changed, more
 * after its end) fails the read, which is thrown from here.
 */
const throughStream = async (
  stream: CompressionStream | DecompressionStream,
  input: Uint8Array<ArrayBuffer>,
  cap: number
): Promise<Uint8Array> => {
  const writer = stream.writable.getWriter();
  // Its failure is the read's too, which is where it is thrown; this keeps it from also being
  // reported as unhandled.
  void writer
    .write(input)
    .then(() => writer.close())
    .catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > cap) {
      void reader.cancel().catch(() => undefined);
      throw new Error("More than a shared season holds.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  chunks.forEach((chunk) => {
    out.set(chunk, at);
    at += chunk.length;
  });
  return out;
};

/**
 * The season as a packed payload, or null where this browser cannot make one.
 *
 * `CompressionStream` is in every current browser (Chrome 80, Safari 16.4, Firefox 113) and is
 * asynchronous, which is why the link is. The format is "deflate", the zlib one, rather than
 * "deflate-raw": it costs eight characters of link for a checksum of what was packed, so a payload
 * with a character changed on the way is refused instead of opening as a season with a different
 * score in it. Measured in Node 24 and in jsdom: a payload cut short, one with a bit flipped and
 * one with bytes added after its end each fail to unpack.
 */
export const packSnapshot = async (snapshot: SharedSnapshot): Promise<string | null> => {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const json = new TextEncoder().encode(JSON.stringify(compactSnapshot(snapshot)));
    if (json.length > MAX_SHARED_SEASON_BYTES) return null;
    const packed = await throughStream(new CompressionStream("deflate"), json, json.length + 1024);
    return PACKED_PREFIX + bytesToUrlBase64(packed);
  } catch {
    return null;
  }
};

/** A packed payload's season, or null: not packed, cut short, changed, or past the cap. */
export const unpackSnapshot = async (payload: string): Promise<SharedSnapshot | null> => {
  if (!payload.startsWith(PACKED_PREFIX) || payload.length > MAX_SHARE_URL_PAYLOAD) return null;
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const packed = urlBase64ToBytes(payload.slice(PACKED_PREFIX.length));
    const json = await throughStream(
      new DecompressionStream("deflate"),
      packed,
      MAX_SHARED_SEASON_BYTES
    );
    return snapshotFromJson(new TextDecoder("utf-8", { fatal: true }).decode(json));
  } catch {
    return null;
  }
};

const shareUrlOf = (baseUrl: string, payload: string, ui: ShareUiState) => {
  if (payload.length > MAX_SHARE_URL_PAYLOAD)
    throw new Error("Snapshot is too large to share as a URL.");
  const params = new URLSearchParams({ s: payload });
  if (ui.view && SHARE_VIEWS.has(ui.view)) params.set("view", ui.view);
  if (ui.teamId) params.set("team", ui.teamId);
  return `${baseUrl.replace(/#.*$/, "")}#${params.toString()}`;
};

/**
 * The link with a plain payload, made at once: the only kind before 17 December 2026, and still
 * what is written where the browser cannot pack one.
 */
export const buildShareUrl = (baseUrl: string, snapshot: SharedSnapshot, ui: ShareUiState = {}) =>
  shareUrlOf(baseUrl, encodeSnapshot(snapshot), ui);

/**
 * The link to copy: packed where that is shorter, plain otherwise, so it is never longer than the
 * link it replaces. Rejects, as `buildShareUrl` throws, for a season too large for either.
 *
 * Measured on the payload, plain against packed: 980 characters against 549 for four teams and
 * four games, 3,898 against 1,217 for the demo season (8 teams, 28 games, 18 played), and 17,031
 * against 3,233 for ten teams' 90 games with full box scores and a CSV import's game ids. The last
 * was past the 7,000 a link may be, as every such season of 34 games or more was, and could not be
 * shared at all; one of that kind now fits up to 245 games (6,921). Packing the 90 took about a
 * millisecond in Node 24.
 */
export const buildShortShareUrl = async (
  baseUrl: string,
  snapshot: SharedSnapshot,
  ui: ShareUiState = {}
) => {
  const plain = encodeSnapshot(snapshot);
  const packed = await packSnapshot(snapshot);
  return shareUrlOf(baseUrl, packed && packed.length < plain.length ? packed : plain, ui);
};

const payloadIn = (hash: string) =>
  hash ? new URLSearchParams(hash.replace(/^#/, "")).get("s") || null : null;

/**
 * The packed payload an address carries, if it carries one. Such a link is opened with
 * `unpackSnapshot`, which takes a moment; `readSharedFromHash` and `sharedLinkUnreadable` say
 * nothing of it, since neither can be known until then.
 */
export const packedShareIn = (hash: string): string | null => {
  const payload = payloadIn(hash);
  return payload?.startsWith(PACKED_PREFIX) ? payload : null;
};

/** The season of a plain link, read at once. Null for a packed one: see `packedShareIn`. */
export const readSharedFromHash = (hash: string): SharedSnapshot | null => {
  const payload = payloadIn(hash);
  if (!payload) return null;
  return decodeSnapshot(payload);
};

/**
 * Whether an address carries a shared season that cannot be read: there, and not a season. A link
 * is a few thousand characters, and messaging apps cut long ones short; what is left decodes to
 * nothing, and the app used to open on its empty start screen without a word about why.
 *
 * Of a plain link. A packed one is unreadable when `unpackSnapshot` gives null, and not before.
 */
export const sharedLinkUnreadable = (hash: string): boolean => {
  const payload = payloadIn(hash);
  if (!payload || payload.startsWith(PACKED_PREFIX)) return false;
  return decodeSnapshot(payload) === null;
};

export const readShareUiStateFromHash = (hash: string): ShareUiState => {
  if (!hash) return {};
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const view = params.get("view");
  const teamId = params.get("team") ?? undefined;
  return {
    view: view && SHARE_VIEWS.has(view as ActiveShareView) ? (view as ActiveShareView) : undefined,
    teamId,
  };
};
