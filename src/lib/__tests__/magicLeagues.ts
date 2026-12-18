import { eliminationNumberForGold, magicForGold, neededResults, withOwedGames } from "../magic";
import { calculateTeams, rankOptionsFromSettings, rankTeams } from "../sim";
import {
  DEFAULT_SETTINGS,
  type GameLog,
  type Matchup,
  type Settings,
  type Team,
  type TeamBase,
} from "../types";

/*
 * Random leagues for the exact search's tests, the same on every run and every machine: the pin
 * (`magicPinned.test.ts`) holds what the search answered for each before it was made quick, and
 * the guard beside it sets the quick search against the plain one on the same leagues.
 */

/** A small deterministic PRNG (mulberry32); `Math.random` would make a failure unrepeatable. */
const mulberry32 = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export type FuzzLeague = {
  seed: number;
  teams: Team[];
  remaining: Matchup[];
  settings: Settings;
  cutoff: number;
  /** The games the search walks: the schedule's and those owed beyond it (`withOwedGames`). */
  searched: number;
};

/**
 * What a win and a tie are worth. The app's default first, then the others a league sets: a tie
 * worth nothing, where losses are read off the points; whole points; a tie worth a win, and worth
 * more than one; nothing for either; quarters, which add exactly; and tenths, which do not, so the
 * plain search is the one that answers.
 */
export const POINTS: readonly (readonly [number, number])[] = [
  [1, 0.5],
  [1, 0],
  [2, 1],
  [3, 1],
  [1, 1],
  [1, 2],
  [0, 0],
  [1, 0.25],
  [0.3, 0.1],
  [3, 0],
];

const final = (away: number, home: number): GameLog => ({
  awayRuns: String(away),
  homeRuns: String(home),
  awayHits: "",
  awayK: "",
  homeHits: "",
  homeK: "",
  innings: "6",
  isFinal: true,
});

export type FuzzOptions = {
  /** How many games the search is to walk, owed ones among them. Drawn from 0 to 9 if not given. */
  gamesLeft?: number;
  /** The index into `POINTS`. Drawn if not given. */
  points?: number;
  /** How many teams. Drawn from 4 to 12 if not given. */
  teamCount?: number;
};

/**
 * One league: a round robin played once or twice, most of it scored with ties among the results,
 * the rest left to play; a cut line anywhere in the table, sometimes at or past its end; and, one
 * time in five, a games-per-team setting that leaves some teams owing games beyond the schedule.
 */
export const fuzzLeague = (seed: number, options: FuzzOptions = {}): FuzzLeague => {
  const random = mulberry32(seed * 7919 + 13);
  const pick = (count: number) => Math.floor(random() * count);
  const teamCount = options.teamCount ?? 4 + pick(9);
  const [winPoints, tiePoints] = POINTS[options.points ?? pick(POINTS.length)] ?? [1, 0.5];
  const gamesLeft = options.gamesLeft ?? pick(10);
  // Ids that do not sort as the roster is ordered: the search once settled ties by them.
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const taken = new Set<string>();
  const bases: TeamBase[] = [];
  while (bases.length < teamCount) {
    const id = `${letters[pick(letters.length)]}${letters[pick(letters.length)]}${bases.length}`;
    if (taken.has(id)) continue;
    taken.add(id);
    bases.push({ id, name: `Club ${id}` });
  }
  const strength = bases.map(() => random());
  const rounds = 1 + pick(2);
  const schedule: Matchup[] = [];
  for (let round = 0; round < rounds; round += 1) {
    bases.forEach((home, i) => {
      bases.slice(i + 1).forEach((away) => {
        const flip = random() < 0.5;
        schedule.push({
          id: `g${schedule.length}`,
          date: `9/${1 + (schedule.length % 28)}`,
          away: flip ? home.id : away.id,
          home: flip ? away.id : home.id,
        });
      });
    });
  }
  // Which games are left: the season's last ones, or scattered through it.
  for (let i = schedule.length - 1; i > 0; i -= 1) {
    if (random() < 0.5) continue;
    const j = pick(i + 1);
    const held = schedule[i];
    const other = schedule[j];
    if (held && other) {
      schedule[i] = other;
      schedule[j] = held;
    }
  }
  const owes = random() < 0.2;
  const owedTarget = owes ? Math.min(gamesLeft, 1 + pick(3)) : 0;
  const left = Math.min(schedule.length, gamesLeft - owedTarget);
  const remaining = schedule.slice(schedule.length - left);
  const playedGames = schedule.slice(0, schedule.length - left);
  const tieRate = 0.03 + random() * 0.25;
  const logs: Record<string, GameLog> = {};
  playedGames.forEach((game) => {
    if (random() < tieRate) {
      const runs = pick(9);
      logs[game.id] = final(runs, runs);
      return;
    }
    const away = strength[bases.findIndex((base) => base.id === game.away)] ?? 0.5;
    const home = strength[bases.findIndex((base) => base.id === game.home)] ?? 0.5;
    const awayWins = random() < 0.5 + (away - home) * 0.4;
    const low = pick(8);
    const high = low + 1 + pick(6);
    logs[game.id] = awayWins ? final(high, low) : final(low, high);
  });
  const cutDraw = random();
  const goldCutoff =
    cutDraw < 0.06 ? teamCount : cutDraw < 0.1 ? teamCount + 1 : 1 + pick(teamCount - 1);
  let settings: Settings = { ...DEFAULT_SETTINGS, winPoints, tiePoints, goldCutoff };
  const table = () =>
    rankTeams(
      calculateTeams(bases, schedule, logs, settings),
      rankOptionsFromSettings(settings)
    ) as Team[];
  let teams = table();
  if (owedTarget > 0) {
    // The setting that leaves about `owedTarget` games owed: one more than the fullest schedule
    // gives every team at least one, so it is stepped up from the least until enough are.
    const scheduled = (team: Team) =>
      team.games + remaining.filter((g) => g.away === team.id || g.home === team.id).length;
    const fewest = Math.min(...teams.map(scheduled));
    for (let perTeam = fewest + 1; perTeam <= fewest + 3; perTeam += 1) {
      const candidate = { ...settings, regularSeasonGamesPerTeam: perTeam };
      const count = withOwedGames(teams, remaining, candidate).length;
      if (count > gamesLeft) break;
      settings = candidate;
      if (count === gamesLeft) break;
    }
    teams = table();
  }
  return {
    seed,
    teams,
    remaining,
    settings,
    cutoff: goldCutoff,
    searched: withOwedGames(teams, remaining, settings).length,
  };
};

/**
 * Every answer the page asks of the search for one league, as lines: each team's magic number and
 * elimination number, and what it cannot do without where `needs` says to ask.
 */
export const answersOf = (league: FuzzLeague, needs: boolean, teamIds?: string[]): string[] => {
  const { teams, remaining, settings, cutoff } = league;
  const asked = teamIds ?? teams.map((team) => team.id);
  return asked.flatMap((id) => {
    const lines = [
      `${id} magic ${JSON.stringify(magicForGold(id, teams, remaining, cutoff, settings))}`,
      `${id} out ${JSON.stringify(eliminationNumberForGold(id, teams, remaining, cutoff, settings))}`,
    ];
    if (needs)
      lines.push(
        `${id} needs ${JSON.stringify(neededResults(id, teams, remaining, cutoff, settings))}`
      );
    return lines;
  });
};

/**
 * A short digest of a league's answers: enough to say they moved, and for which league. Two
 * 32-bit hashes run side by side over the text (cyrb53), written out as hex.
 */
export const digestOf = (lines: string[]) => {
  const text = lines.join("\n");
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    high = Math.imul(high ^ code, 2654435761);
    low = Math.imul(low ^ code, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  return [high, low].map((part) => (part >>> 0).toString(16).padStart(8, "0")).join("");
};

/** One league of the pin: how it is drawn and what is asked of it. */
export type PinnedLeague = {
  /** `A` up to nine games left, `B` ten to twelve, `C` thirteen to the limit of fifteen. */
  tier: "A" | "B" | "C";
  seed: number;
  options: FuzzOptions;
  /** Whether the needed results are asked too, which they are with two to six games left. */
  needs: boolean;
  /** Every team, or the three the cut line is about: the top, the last one in, the first one out. */
  asked: "all" | "bubble";
};

/**
 * The leagues whose answers are pinned. The first tier draws everything, the inexact points among
 * them; the later ones step through the games left and the points a league sets, leaving out the
 * tenths the plain search still answers, since those are as slow as they were.
 */
export const pinnedLeagues = (): PinnedLeague[] => {
  const late = [0, 1, 2, 3, 4, 5, 6, 7, 9];
  const last = [0, 1, 0, 2];
  return [
    ...Array.from({ length: 240 }, (_, i): PinnedLeague => {
      return { tier: "A", seed: 1 + i, options: {}, needs: true, asked: "all" };
    }),
    ...Array.from({ length: 36 }, (_, i): PinnedLeague => {
      const points = late[Math.floor(i / 3) % late.length] ?? 0;
      const options = { gamesLeft: 10 + (i % 3), points, teamCount: 7 + (i % 6) };
      return { tier: "B", seed: 1001 + i, options, needs: false, asked: "all" };
    }),
    ...Array.from({ length: 12 }, (_, i): PinnedLeague => {
      const points = last[Math.floor(i / 3)] ?? 0;
      const options = { gamesLeft: 13 + (i % 3), points, teamCount: 7 + ((i * 5) % 6) };
      return { tier: "C", seed: 2001 + i, options, needs: false, asked: "bubble" };
    }),
  ];
};

/** The answers pinned for one league (`answersOf`), for the teams it is asked about. */
export const pinnedAnswers = (pinned: PinnedLeague): { league: FuzzLeague; lines: string[] } => {
  const league = fuzzLeague(pinned.seed, pinned.options);
  const at = (index: number) => league.teams[index]?.id;
  const bubble = [at(0), at(league.cutoff - 1), at(league.cutoff)].filter(
    (id, index, all): id is string => id !== undefined && all.indexOf(id) === index
  );
  return {
    league,
    lines: answersOf(
      league,
      // One game left is read off its scores, not searched (`lastGameNeeds`), and slowly.
      pinned.needs && league.searched >= 2 && league.searched <= 6,
      pinned.asked === "all" ? undefined : bubble
    ),
  };
};
