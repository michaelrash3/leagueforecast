import { describe, expect, it } from "vitest";
import { parseScheduleText, type ParsedScheduleText } from "../scheduleText";

/**
 * What is on a pasted line beside the opponent and the result, which used to be read into the
 * opponent's name and so made a new team of it, or took the score off the game without a word. Each
 * paste here came in wrong before the reader was taught it; none of them is in `skipped` unless it
 * says so.
 */
const TODAY = "2026-10-26";
const read = (lines: string[]): ParsedScheduleText => parseScheduleText(lines.join("\n"), TODAY);
const game = (teamB: string, date?: string, score?: [number, number], teamA?: string) => ({
  teamB,
  ...(teamA ? { teamA } : {}),
  ...(date ? { date } : {}),
  ...(score ? { scoreA: score[0], scoreB: score[1] } : {}),
});

describe("a pasted schedule's asides are never a team", () => {
  it.each<[string, string[], ReturnType<typeof game>[]]>([
    [
      "a status in brackets after the result",
      ["August 2026", "SAT 22 vs. Velocirabbits W 6-5 (F/8)", "SUN 23 @ Ambush L 2-3 (Final)"],
      [game("Velocirabbits", "2026-08-22", [6, 5]), game("Ambush", "2026-08-23", [2, 3])],
    ],
    [
      "the innings on the status, and the status before the result",
      [
        "vs. Velocirabbits W 6-5 Final/6",
        "8/22/2026 vs. Storm Final W 6-5",
        "@ Ambush 6-5 (8 inn)",
      ],
      [
        game("Velocirabbits", undefined, [6, 5]),
        game("Storm", "2026-08-22", [6, 5]),
        game("Ambush", undefined, [6, 5]),
      ],
    ],
    [
      "a start written without its minutes, or with its time zone, or as Noon",
      [
        "August 2026",
        "SUN 23 6pm @ Ambush L 2-3",
        "SUN 23 6 PM @ Ambush",
        "SAT 22 6:00 PM EDT vs. Velocirabbits",
        "SAT 22 Noon vs. Velocirabbits",
        "8/29/2026 6pm Storm",
      ],
      [
        game("Ambush", "2026-08-23", [2, 3]),
        game("Ambush", "2026-08-23"),
        game("Velocirabbits", "2026-08-22"),
        game("Velocirabbits", "2026-08-22"),
        game("Storm", "2026-08-29"),
      ],
    ],
    [
      "a start not set yet, a start after the opponent, and a field",
      [
        "August 2026",
        "SAT 22 TBD vs. Velocirabbits",
        "SAT 22 vs. Velocirabbits 6:00 PM",
        "SAT 22 vs. Velocirabbits Field 3",
      ],
      [
        game("Velocirabbits", "2026-08-22"),
        game("Velocirabbits", "2026-08-22"),
        game("Velocirabbits", "2026-08-22"),
      ],
    ],
    [
      "which game of a doubleheader it is",
      [
        "8/22/2026 vs. Storm (DH)",
        "8/22/2026 vs. Storm Game 2 W 6-5",
        "8/22/2026 vs. Storm W 6-5 Game 2",
        "8/23/2026 Game 1 vs. Storm",
        "8/23/2026 vs. Storm DH",
      ],
      [
        game("Storm", "2026-08-22"),
        game("Storm", "2026-08-22", [6, 5]),
        game("Storm", "2026-08-22", [6, 5]),
        game("Storm", "2026-08-23"),
        game("Storm", "2026-08-23"),
      ],
    ],
    [
      "a level result with Tie after it",
      ["August 2026", "SAT 22 vs. Velocirabbits 6-6 Tie"],
      [game("Velocirabbits", "2026-08-22", [6, 6])],
    ],
    [
      "a day written with commas in it, on a line and in a table's first cell",
      ["Sat, Aug 22, 2026 vs. Velocirabbits W 6-5", "August 29, 2026,Storm,6,5"],
      [game("Velocirabbits", "2026-08-22", [6, 5]), game("Storm", "2026-08-29", [6, 5])],
    ],
    [
      "a line naming both sides, which is the two of them and not one team",
      ["8/22/2026 Comets vs Rockets 6-5", "8/23/2026 Comets @ Rockets"],
      [
        game("Rockets", "2026-08-22", [6, 5], "Comets"),
        game("Rockets", "2026-08-23", undefined, "Comets"),
      ],
    ],
  ])("%s", (_name, lines, games) => {
    expect(read(lines)).toEqual({ games, skipped: [] });
  });

  it.each<[string, string[], ReturnType<typeof game>[]]>([
    [
      "a start time between the date and the opponent of a table with no header",
      ["8/22/2026,6:00 PM,Velocirabbits,W 6-5", "8/23/2026,9:00 AM,Ambush,L 2-3"],
      [game("Velocirabbits", "2026-08-22", [6, 5]), game("Ambush", "2026-08-23", [2, 3])],
    ],
    [
      "a weekday, a start and a field around them, between tabs",
      [
        "8/22/2026\tSat\t6:00 PM\tvs. Velocirabbits\tW 6-5\tField 3",
        "8/23/2026\tSun\t9:00 AM\t@ Ambush\tL 2-3\tField 1",
      ],
      [game("Velocirabbits", "2026-08-22", [6, 5]), game("Ambush", "2026-08-23", [2, 3])],
    ],
    [
      "an opponent and its result alone, and a result with a place after it",
      ["Velocirabbits,W 6-5"],
      [game("Velocirabbits", undefined, [6, 5])],
    ],
    [
      "a whole result in the third cell, with a place after it",
      ["8/22/2026,Velocirabbits,W 6-5,Riverside Park"],
      [game("Velocirabbits", "2026-08-22", [6, 5])],
    ],
    [
      "a status on the result in its cell",
      [
        "Date,Opponent,Result",
        "2026-08-24,Storm,L 3-10 F/6",
        "2026-08-25,Storm,W 7-6 (F/8)",
        "2026-08-26,Storm,Final 6-5",
        "2026-08-27,Storm,6-6 Tie",
      ],
      [
        game("Storm", "2026-08-24", [3, 10]),
        game("Storm", "2026-08-25", [7, 6]),
        game("Storm", "2026-08-26", [6, 5]),
        game("Storm", "2026-08-27", [6, 6]),
      ],
    ],
    [
      "a header printed again partway down",
      [
        "Date,Home Team,Home Team Score,Away Team,Away Team Score",
        "8/22/2026,Storm,6,Ambush,5",
        "Date,Home Team,Home Team Score,Away Team,Away Team Score",
        "8/29/2026,Comets,3,Rockets,2",
      ],
      [
        game("Ambush", "2026-08-22", [6, 5], "Storm"),
        game("Rockets", "2026-08-29", [3, 2], "Comets"),
      ],
    ],
    [
      "one team's header printed again",
      [
        "Date,Opponent,Result",
        "8/22/2026,Storm,W 6-5",
        "Date,Opponent,Result",
        "8/29/2026,Ambush,L 2-3",
      ],
      [game("Storm", "2026-08-22", [6, 5]), game("Ambush", "2026-08-29", [2, 3])],
    ],
  ])("in a table: %s", (_name, lines, games) => {
    expect(read(lines)).toEqual({ games, skipped: [] });
  });

  it.each<[string, string[]]>([
    ["a result that says two things", ["@ Storm T 5-3"]],
    ["a level-game word on two different numbers", ["8/22/2026 vs. Storm 6-5 Tie"]],
    ["a result this reader cannot place", ["8/22/2026 vs. Storm 6-5 in 8"]],
    ["a record, which ends like a score", ["Record: 5-3", "Overall 12-4"]],
    ["a day's heading with a start and a field", ["August 2026", "Sat 22 6:00 PM Field 3"]],
    ["a page's count under a month", ["August 2026", "1 of 2"]],
    ["a result letter on a line naming both sides", ["8/22/2026 Comets vs Rockets W 6-5"]],
    ["three sides", ["8/22/2026 Comets vs Rockets vs Storm"]],
    ["a row of nothing but a start and a field", ["6:00 PM,Field 3"]],
  ])("hands back %s as skipped", (_name, lines) => {
    const [heading, ...rest] = lines;
    const skipped = heading === "August 2026" ? rest : lines;
    expect(read(lines)).toEqual({ games: [], skipped });
  });

  it("skips a row whose opponent's cell holds a start, under columns it guessed", () => {
    expect(read(["8/22/2026,Storm,W 6-5", "8/23/2026,6:00 PM,Ambush"])).toEqual({
      games: [game("Storm", "2026-08-22", [6, 5])],
      skipped: ["8/23/2026,6:00 PM,Ambush"],
    });
  });

  it("keeps a row of data that holds two of a header's words", () => {
    // Only the same header again is passed over: "Home" and "Final" are both words a header uses.
    expect(
      read([
        "Date,Opponent,Home/Away,Result",
        "8/22/2026,Storm,Home,Final",
        "8/23/2026,Ambush,Away,W 6-5",
      ])
    ).toEqual({
      games: [game("Storm", "2026-08-22"), game("Ambush", "2026-08-23", [6, 5])],
      skipped: [],
    });
  });

  it("leaves a name that only looks like an aside", () => {
    // A team called for its diamond, one whose age span ends its name, and a place after "at",
    // which is as likely a word of the name: none is taken off.
    expect(
      read([
        "8/22/2026 vs. Diamond Sox W 6-5",
        "11/22/2026 vs. Bombers 9-10U",
        "8/23/2026 vs. Storm at Bat",
        "8/24/2026 vs. Game Changers",
      ])
    ).toEqual({
      games: [
        game("Diamond Sox", "2026-08-22", [6, 5]),
        game("Bombers 9-10U", "2026-11-22"),
        game("Storm at Bat", "2026-08-23"),
        game("Game Changers", "2026-08-24"),
      ],
      skipped: [],
    });
  });
});
