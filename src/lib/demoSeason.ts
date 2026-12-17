/**
 * A season with games already played, for someone who wants to see what the app does before they
 * have a schedule of their own. The teams are invented and nothing here is saved — the caller
 * decides whether it replaces what is stored.
 */
import { shiftIsoDay } from "./date";
import { createTeamId } from "./sim";
import { DEFAULT_SETTINGS, type GameLog, type Matchup, type TeamBase } from "./types";
import { blankLog } from "./util";

const DEMO_TEAM_NAMES = [
  "Northside Knockouts",
  "River City Rockets",
  "Metro Mashers",
  "Lakeside Legends",
  "Capital Crushers",
  "East End Eagles",
  "Westfield Whales",
  "Southtown Sluggers",
];

/** The round with finals and games still to play in it, which is played on the day given. */
const ROUND_IN_PLAY = 4;

/**
 * The days the seven rounds are played, as League Standings keeps a date ("M/D"): a week apart,
 * the fifth on `today`, so four rounds are behind it and two ahead, and none outside the half of
 * the baseball year `today` is in (August to December, January to July).
 *
 * They were one fixed spring, April 5 to May 17, which `today` of 3 May 2026 still gives. A League
 * Standings date carries no year: Team Rankings reads it in the year of the page the season is put
 * on (`dateInSquadYear`), and counts no score dated after today (`countsTowardRating`). So the demo
 * put on the page any day from August to April offers was eighteen finals in a spring still to
 * come, and the page said "Add a game in Games to start ranking teams" over a full schedule, both
 * halves "not played": seen on 1 December 2026, on "9U 2027". From May to July it counted. Dated
 * from the day it is loaded, its finals are played and its rest is still to come, on any day.
 *
 * Kept inside the half because a round over the line is in another season: one before August 1 is
 * last year's squad, off the page, and a season on both sides of New Year is not one this app's
 * leagues play. In a half's first four weeks the early rounds share its first day, and in its last
 * two the late ones its last.
 */
const demoRoundDates = (today: string): string[] => {
  const year = Number(today.slice(0, 4));
  const fall = Number(today.slice(5, 7)) >= 8;
  const first = fall ? `${year}-08-01` : `${year}-01-01`;
  const last = fall ? `${year}-12-31` : `${year}-07-31`;
  return Array.from({ length: DEMO_TEAM_NAMES.length - 1 }, (_, round) => {
    const day = shiftIsoDay(today, (round - ROUND_IN_PLAY) * 7);
    const kept = day < first ? first : day > last ? last : day;
    return `${Number(kept.slice(5, 7))}/${Number(kept.slice(8, 10))}`;
  });
};

/**
 * `today` is an ISO day, the one the season is loaded on (`todayIsoDay`). Asked for, not read off
 * the clock here, so a test that reads the demo says which day it is.
 */
export const buildDemoSeason = (today: string) => {
  const existingIds = new Set<string>();
  const demoTeams: TeamBase[] = DEMO_TEAM_NAMES.map((name) => ({
    id: createTeamId(name, existingIds),
    name,
  }));
  const demoMatchups: Matchup[] = [];
  const demoLogs: Record<string, GameLog> = {};
  const dates = demoRoundDates(today);
  let gameIndex = 1;

  for (let round = 0; round < demoTeams.length - 1; round += 1) {
    for (let slot = 0; slot < demoTeams.length / 2; slot += 1) {
      const awayIndex = (round + slot) % demoTeams.length;
      const homeIndex = (demoTeams.length - 1 - slot + round) % demoTeams.length;
      if (awayIndex === homeIndex) continue;
      const away = demoTeams[awayIndex];
      const home = demoTeams[homeIndex];
      if (!away || !home) continue;
      const id = `demo-${String(gameIndex).padStart(2, "0")}`;
      demoMatchups.push({ id, date: dates[round] ?? "", away: away.id, home: home.id });

      if (gameIndex <= 18) {
        const awayRuns = 6 + ((gameIndex * 3 + awayIndex) % 9);
        const homeRuns = 5 + ((gameIndex * 5 + homeIndex) % 9);
        demoLogs[id] = {
          innings: "6",
          awayRuns: String(awayRuns === homeRuns ? awayRuns + 1 : awayRuns),
          awayHits: String(Math.max(awayRuns + 3, 8 + ((gameIndex + awayIndex) % 8))),
          awayK: String(2 + ((gameIndex + awayIndex) % 6)),
          homeRuns: String(homeRuns),
          homeHits: String(Math.max(homeRuns + 3, 8 + ((gameIndex + homeIndex) % 8))),
          homeK: String(2 + ((gameIndex + homeIndex) % 6)),
          isFinal: true,
        };
      } else {
        demoLogs[id] = blankLog();
      }
      gameIndex += 1;
    }
  }

  return {
    teams: demoTeams,
    matchups: demoMatchups,
    logs: demoLogs,
    settings: {
      ...DEFAULT_SETTINGS,
      seasonLabel: "Demo League Forecast",
      goldCutoff: 4,
      regularSeasonGamesPerTeam: demoTeams.length - 1,
    },
  };
};
