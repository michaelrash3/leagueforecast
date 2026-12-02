import { displayName } from "./format";
import { eliminationNumberForGold, magicForGold, withOwedGames } from "./magic";
import { standingsPoints } from "./sim";
import { formatGoldPct } from "./standingsView";
import { inPlayingOrder } from "./stillToCome";
import type { Matchup, Settings, SwingGame, TeamWithProjection } from "./types";

/**
 * Days from today to a date of the season (`seasonDaysFromToday`), which puts a team's next games
 * in the order they are played (`inPlayingOrder`), as its swing games are. The schedule stores its
 * games in the order they were made, which need not be that: a round robin its pairings, with the
 * dates typed in afterwards, and read in that order a team was told it was out if a side it played
 * two weeks on beat it "next".
 */
type DaysFromToday = (date: string) => number | null;

export type ClinchingPathNote = {
  teamId: string;
  teamName: string;
  seed: number;
  projectedSeed: number;
  goldPct: number;
  /** The odds as Standings writes them (`formatGoldPct`): "<1%", "99%+", else the whole percent. */
  goldPctLabel: string;
  status: TeamWithProjection["goldStatus"];
  priority: number;
  notes: string[];
};

export type ClinchingPathInput = {
  team: TeamWithProjection;
  teams: TeamWithProjection[];
  remaining: Matchup[];
  cutoff: number;
  settings: Settings;
  swings: SwingGame[];
  exactLimit?: number;
  daysFromToday: DaysFromToday;
};

const plural = (count: number, singular: string, pluralText = `${singular}s`) =>
  `${count} ${count === 1 ? singular : pluralText}`;

const remainingGamesFor = (teamId: string, remaining: Matchup[]) =>
  remaining.filter((game) => game.away === teamId || game.home === teamId);

const opponentFor = (teamId: string, game: Matchup, teamsById: Map<string, TeamWithProjection>) => {
  const opponentId = game.away === teamId ? game.home : game.away;
  return displayName(teamsById.get(opponentId)?.name ?? opponentId);
};

const firstCutLineHelp = (
  team: TeamWithProjection,
  teams: TeamWithProjection[],
  remaining: Matchup[],
  cutoff: number,
  daysFromToday: DaysFromToday
) => {
  const teamsById = new Map(teams.map((item) => [item.id, item]));
  const rivals = teams
    .filter((other) => other.id !== team.id)
    .filter((other) => (other.rank ?? 99) <= cutoff)
    .filter((other) => Math.abs((other.rank ?? 99) - cutoff) <= 3)
    .sort((a, b) => (b.rank ?? 99) - (a.rank ?? 99));

  for (const rival of rivals) {
    // The rival's next game the team is not in.
    const [game] = inPlayingOrder(
      remaining.filter(
        (item) =>
          (item.away === rival.id || item.home === rival.id) &&
          item.away !== team.id &&
          item.home !== team.id
      ),
      daysFromToday
    );
    if (!game) continue;
    const opponentName = opponentFor(rival.id, game, teamsById);
    return `${displayName(team.name)} get help if ${displayName(rival.name)} lose to ${opponentName}.`;
  }
  return "Needs help from teams above the line.";
};

export const clinchingPathForTeam = ({
  team,
  teams,
  remaining,
  cutoff,
  settings,
  swings,
  exactLimit = 14,
  daysFromToday,
}: ClinchingPathInput): ClinchingPathNote => {
  const teamName = displayName(team.name);
  const seed = team.rank ?? 99;
  const projectedSeed = team.projectedRank ?? 99;
  const goldPct = Math.round(team.goldPct);
  const teamRemaining = remainingGamesFor(team.id, remaining);
  /*
   * The games the exact search walks, those each team owes beyond the schedule among them
   * (`withOwedGames`): they count toward the limit it is asked within and among a team's games
   * left. Only a scheduled game has an opponent to name, so the notes name scheduled games alone.
   */
  const searched = withOwedGames(teams, remaining, settings);
  const teamGamesLeft = remainingGamesFor(team.id, searched).length;
  const teamsById = new Map(teams.map((item) => [item.id, item]));
  const insideNow = seed <= cutoff;
  const insideProjected = projectedSeed <= cutoff;
  const bubbleDistance = Math.min(Math.abs(seed - cutoff), Math.abs(projectedSeed - cutoff));
  const notes: string[] = [];
  let effectiveStatus = team.goldStatus;

  if (team.goldStatus === "Clinched") {
    notes.push("Gold spot clinched; remaining games are for seeding and tiebreak cushion.");
  } else if (team.goldStatus === "Eliminated") {
    notes.push("Eliminated from Gold Bracket contention; can only play spoiler.");
  } else if (searched.length <= exactLimit) {
    const elimination = eliminationNumberForGold(team.id, teams, remaining, cutoff, settings);

    // A tie the tiebreakers settle is not an elimination, however it reads on points.
    if (
      elimination.type === "elimination" &&
      elimination.opponentLossesNeeded === 0 &&
      !elimination.tiebreak
    ) {
      effectiveStatus = "Eliminated";
      notes.push("Eliminated from Gold Bracket contention; can only play spoiler.");
    } else {
      const magic = magicForGold(team.id, teams, remaining, cutoff, settings);

      if (magic.type === "clinched") {
        effectiveStatus = "Clinched";
        notes.push("Gold spot clinched; remaining games are for seeding and tiebreak cushion.");
      } else if (magic.type === "magic" && magic.tiebreak) {
        notes.push(
          magic.ownWinsNeeded > 0
            ? `${plural(magic.ownWinsNeeded, "win")} guarantees at least a share of the last spot; the tiebreakers decide.`
            : "Level for the last Gold spot at worst; the tiebreakers decide."
        );
      } else if (magic.type === "magic" && magic.ownWinsNeeded > 0) {
        if (magic.ownWinsNeeded >= teamGamesLeft) {
          notes.push("Controls a Gold spot by winning out.");
        } else {
          notes.push(`Clinches with ${plural(magic.ownWinsNeeded, "win")}.`);
        }
      } else if (insideNow && insideProjected) {
        notes.push("Controls the Gold spot if the current pace holds.");
      } else if (!insideNow) {
        notes.push(firstCutLineHelp(team, teams, remaining, cutoff, daysFromToday));
      }

      if (elimination.type === "elimination" && elimination.tiebreak) {
        notes.push(
          elimination.opponentLossesNeeded === 0
            ? "Only a won tiebreak can still put them in."
            : `After ${plural(elimination.opponentLossesNeeded, "more loss", "more losses")}, only a won tiebreak keeps them in.`
        );
      } else if (elimination.type === "elimination" && elimination.opponentLossesNeeded > 0) {
        const [nextOwnGame] = inPlayingOrder(teamRemaining, daysFromToday);
        if (elimination.opponentLossesNeeded === 1 && nextOwnGame) {
          const opponentName = opponentFor(team.id, nextOwnGame, teamsById);
          notes.push(`Eliminated if ${opponentName} beat them next.`);
        } else {
          notes.push(
            `Out after ${plural(elimination.opponentLossesNeeded, "more loss", "more losses")}.`
          );
        }
      }
    }
  } else if (insideNow && insideProjected) {
    notes.push("Controls a Gold spot by protecting the current cut-line cushion.");
  } else if (!insideNow && insideProjected) {
    notes.push(
      "Projected path reaches Gold, but the team still needs the swing games to break their way."
    );
  } else if (!insideNow) {
    notes.push(firstCutLineHelp(team, teams, remaining, cutoff, daysFromToday));
  } else {
    notes.push("Currently above the line, but the projected path is fragile.");
  }

  if (effectiveStatus !== "Clinched" && effectiveStatus !== "Eliminated") {
    swings.slice(0, 2).forEach((swing) => {
      if (swing.winSeed <= cutoff && swing.lossSeed > cutoff) {
        notes.push(
          `${swing.teamIsAway ? "At" : "Vs"} ${swing.opponentName}: win projects inside Gold (#${swing.winSeed}); loss falls outside (#${swing.lossSeed}).`
        );
      } else if (swing.winSeed <= cutoff && swing.lossSeed <= cutoff && bubbleDistance <= 2) {
        notes.push(
          `${swing.teamIsAway ? "At" : "Vs"} ${swing.opponentName}: win protects the path (#${swing.winSeed}); loss still projects #${swing.lossSeed}.`
        );
      } else if (swing.winSeed > cutoff && !insideNow && bubbleDistance <= 3) {
        notes.push(
          `${swing.teamIsAway ? "At" : "Vs"} ${swing.opponentName}: win projects #${swing.winSeed}; extra help is still needed.`
        );
      }
    });
  }

  if (notes.length === 0) {
    notes.push(
      teamGamesLeft === 0
        ? "No games left; Gold fate depends on other finalized results."
        : "Needs wins plus help from teams above the line."
    );
  }

  const uniqueNotes = [...new Set(notes)].slice(0, 3);
  const statusWeight = effectiveStatus === "Alive" || effectiveStatus === "In" ? 30 : 0;
  const cutLineWeight = Math.max(0, 16 - bubbleDistance * 4);
  const projectionWeight = insideNow !== insideProjected ? 15 : 0;
  const oddsWeight = Math.min(
    15,
    Math.abs(50 - goldPct) <= 35 ? 15 - Math.abs(50 - goldPct) / 4 : 0
  );

  return {
    teamId: team.id,
    teamName,
    seed,
    projectedSeed,
    goldPct,
    goldPctLabel: formatGoldPct({ ...team, goldStatus: effectiveStatus }),
    status: effectiveStatus,
    priority: statusWeight + cutLineWeight + projectionWeight + oddsWeight,
    notes: uniqueNotes,
  };
};

export const clinchingPathsForTeams = (
  teams: TeamWithProjection[],
  remaining: Matchup[],
  cutoff: number,
  settings: Settings,
  swingsForTeam: (teamId: string) => SwingGame[],
  options: { limit?: number; exactLimit?: number; daysFromToday: DaysFromToday }
): ClinchingPathNote[] => {
  const limit = options.limit ?? 8;
  const ordered = [...teams].sort((a, b) => {
    const aBubble = Math.min(Math.abs((a.rank ?? 99) - cutoff), Math.abs(a.projectedRank - cutoff));
    const bBubble = Math.min(Math.abs((b.rank ?? 99) - cutoff), Math.abs(b.projectedRank - cutoff));
    return aBubble - bBubble || Math.abs(50 - a.goldPct) - Math.abs(50 - b.goldPct);
  });

  return ordered
    .filter((team) => team.goldStatus !== "Clinched" && team.goldStatus !== "Eliminated")
    .map((team) =>
      clinchingPathForTeam({
        team,
        teams,
        remaining,
        cutoff,
        settings,
        swings: swingsForTeam(team.id),
        exactLimit: options.exactLimit,
        daysFromToday: options.daysFromToday,
      })
    )
    .filter((path) => path.status !== "Clinched" && path.status !== "Eliminated")
    .sort((a, b) => b.priority - a.priority || a.seed - b.seed)
    .slice(0, limit);
};

export const goldCutLineSnapshot = (
  teams: TeamWithProjection[],
  cutoff: number,
  settings: Settings
) => {
  const lastIn = teams.find((team) => (team.rank ?? 99) === cutoff);
  const firstOut = teams.find((team) => (team.rank ?? 99) === cutoff + 1);
  return {
    lastInName: lastIn ? displayName(lastIn.name) : "—",
    firstOutName: firstOut ? displayName(firstOut.name) : "—",
    pointsGap:
      lastIn && firstOut
        ? standingsPoints(lastIn, settings) - standingsPoints(firstOut, settings)
        : null,
  };
};
