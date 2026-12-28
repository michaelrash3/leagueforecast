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

/**
 * What the reader above was taught took too much with it: each paste here was read right before
 * asides were passed over, and came in wrong, or not at all, once they were. The names are the
 * point, a wrong one being a new team in the pool; the dates and scores are pinned beside them.
 */
describe("a pasted schedule's names are not taken for its asides", () => {
  it.each<[string, string[]]>([
    [
      "tabs",
      ["Sat 8/22\tStorm\t6:00 PM\tRiverside Park", "Sun 8/23\tAmbush\t1:00 PM\tLegion Field"],
    ],
    ["commas", ["Sat 8/22,Storm,6:00 PM,Riverside Park", "Sun 8/23,Ambush,1:00 PM,Legion Field"]],
  ])("reads a day written with its weekday as the day, not the team, between %s", (_name, rows) => {
    // With the start passed over, the three cells left were an opponent and two scores, and every
    // row was a game against its own day.
    expect(read(rows)).toEqual({ games: [game("Storm"), game("Ambush")], skipped: [] });
    expect(read(["2026", ...rows])).toEqual({
      games: [game("Storm", "2026-08-22"), game("Ambush", "2026-08-23")],
      skipped: [],
    });
  });

  it("reads a day with its weekday in a Date column", () => {
    expect(
      read([
        "Date\tOpponent\tResult",
        "Sat 8/22/2026\tStorm\tW 6-5",
        "Sun. 8/23/2026\tAmbush\tL 2-3",
      ])
    ).toEqual({
      games: [game("Storm", "2026-08-22", [6, 5]), game("Ambush", "2026-08-23", [2, 3])],
      skipped: [],
    });
  });

  it("keeps a headed row's columns where its day holds a comma", () => {
    // The day was put back together before the header was asked which commas were its own: the Day
    // column was lost and the row was a game against "Sat, Aug 22, Storm,", and a game's number
    // after the day was the day's year.
    expect(
      read([
        "2026",
        "Day, Date, Opponent, Result",
        "Sat, Aug 22, Storm, W 6-5",
        "Sun, Aug 23, Ambush, L 2-3",
      ])
    ).toEqual({
      games: [game("Storm", "2026-08-22", [6, 5]), game("Ambush", "2026-08-23", [2, 3])],
      skipped: [],
    });
    expect(
      read([
        "2026",
        "Date,Game,Opponent,Result",
        "Aug 22,1004,Storm,W 6-5",
        '"Aug 23, 2026",1005,Ambush,L 2-3',
      ])
    ).toEqual({
      games: [game("Storm", "2026-08-22", [6, 5]), game("Ambush", "2026-08-23", [2, 3])],
      skipped: [],
    });
    // A day's own comma is still its own where the header has one column for it.
    expect(read(["Date,Opponent,Result", "Aug 22, 2026,Storm,W 6-5"])).toEqual({
      games: [game("Storm", "2026-08-22", [6, 5])],
      skipped: [],
    });
    // Nor is the first cell that could be a name the opponent, where the header has fewer columns
    // than the commas make.
    expect(read(["Date,Site,Opponent,Result", "Aug 22, 2026,Smithtown HS,Storm,W 6-5"])).toEqual({
      games: [game("Storm", "2026-08-22", [6, 5])],
      skipped: [],
    });
    // A header under a line that was read whole is still asked.
    expect(
      read([
        "Sat, 8/15/2026 vs. Wolves",
        "Day, Date, Opponent, Result",
        "Sat, Aug 22, Storm, W 6-5",
      ])
    ).toEqual({
      games: [game("Wolves", "2026-08-15"), game("Storm", undefined, [6, 5])],
      skipped: [],
    });
    // And a name that starts like a month is a name: "Mayhem 2" was the second of May, no column
    // fitted, and the row was read as a line.
    expect(read(["2026", "Day, Date, Opp, Final", "Sunday, Jun 7, Mayhem 2, W 8-6"])).toEqual({
      games: [game("Mayhem 2", "2026-06-07", [8, 6])],
      skipped: [],
    });
  });

  it("dates a table by its Date column where a Day column comes first", () => {
    expect(read(["Day\tDate\tOpponent\tResult", "Sat\t8/22/2026\tStorm\tW 6-5"])).toEqual({
      games: [game("Storm", "2026-08-22", [6, 5])],
      skipped: [],
    });
  });

  it("keeps an age division, a season and a record on a name", () => {
    // Only two ages a year apart were let through, so the divisions most leagues play in were each
    // a score left in the name, and the line was handed back as skipped.
    expect(parseScheduleText("8/22/2026 vs. Babe Ruth 13-15 Blue W 6-5", TODAY)).toEqual({
      games: [{ teamB: "Babe Ruth 13-15 Blue", date: "2026-08-22", scoreA: 6, scoreB: 5 }],
      skipped: [],
    });
    expect(
      read([
        "8/23/2026 vs. Cal Ripken 8-10 Red",
        "8/24/2026 @ Smithtown 10-12 All Stars L 2-3",
        "8/25/2026 vs. Storm 2025-26 W 4-1",
        "8/26/2026 vs. Storm (10-2) W 6-5",
        "8/27/2026 vs. Legion 13-18 Gold",
        "8/28/2026 vs. Ambush 25-26 W 3-2",
        "August 29, 2026 vs. Babe Ruth 13-15 Blue W 6-5",
      ])
    ).toEqual({
      games: [
        game("Cal Ripken 8-10 Red", "2026-08-23"),
        game("Smithtown 10-12 All Stars", "2026-08-24", [2, 3]),
        game("Storm 2025-26", "2026-08-25", [4, 1]),
        game("Storm (10-2)", "2026-08-26", [6, 5]),
        game("Legion 13-18 Gold", "2026-08-27"),
        game("Ambush 25-26", "2026-08-28", [3, 2]),
        game("Babe Ruth 13-15 Blue", "2026-08-29", [6, 5]),
      ],
      skipped: [],
    });
  });

  it("still hands back a name with a score left in it", () => {
    // No division is as wide as 9-17 or 5-9, and none runs backwards.
    const lines = [
      "8/22/2026 vs. Storm 9-17 in 8",
      "8/23/2026 vs. Storm 6-5 in 8",
      "8/24/2026 vs. Storm 5-9 in 8",
    ];
    expect(read(lines)).toEqual({ games: [], skipped: lines });
  });

  it("reads a name like that from its cell", () => {
    // Its row was sent to be read as a line, which could not be: skipped under a header, and with
    // none a game against "8/22/2026,Babe Ruth 13-15 Blue,".
    const rows = [
      "8/22/2026,Babe Ruth 13-15 Blue,W 6-5",
      "8/23/2026,Storm (10-2),",
      "8/24/2026,Storm 2025-26,L 1-2",
    ];
    const games = [
      game("Babe Ruth 13-15 Blue", "2026-08-22", [6, 5]),
      game("Storm (10-2)", "2026-08-23"),
      game("Storm 2025-26", "2026-08-24", [1, 2]),
    ];
    expect(read(["Date,Opponent,Result", ...rows])).toEqual({ games, skipped: [] });
    expect(read(rows)).toEqual({ games, skipped: [] });
  });

  it("reads as a line what its day's comma cut before a name like that", () => {
    // The second "cell" starts with the day's year, and a division in it is no sign it is a cell.
    expect(
      read(["Sat Aug 22, 2026 Babe Ruth 13-15 Blue W 6-5", "Sun Aug 23, 2026 Storm 2025-26"])
    ).toEqual({
      games: [
        game("Babe Ruth 13-15 Blue", "2026-08-22", [6, 5]),
        game("Storm 2025-26", "2026-08-23"),
      ],
      skipped: [],
    });
  });

  it("leaves a state's two letters after the start on a name with no marker", () => {
    expect(
      read([
        "8/22/2026 6:00 PM CT Bulldogs W 6-5",
        "8/23/2026 6:00 PM MT Rebels",
        "8/24/2026 6:00 PM PT Cruisers",
        "8/25/2026 6:00 PM ET Baseball",
      ])
    ).toEqual({
      games: [
        game("CT Bulldogs", "2026-08-22", [6, 5]),
        game("MT Rebels", "2026-08-23"),
        game("PT Cruisers", "2026-08-24"),
        game("ET Baseball", "2026-08-25"),
      ],
      skipped: [],
    });
    // Before the marker they are the zone, as are three letters and letters in brackets anywhere.
    expect(
      read([
        "8/26/2026 6:00 PM CT vs. Bulldogs W 6-5",
        "8/27/2026 6:00 PM CT Game 2 vs. Bulldogs",
        "8/28/2026 6:00 PM EDT Bulldogs",
        "8/29/2026 6:00 PM (CT) Bulldogs",
        "8/30/2026 6:00 PM CT",
      ])
    ).toEqual({
      games: [
        game("Bulldogs", "2026-08-26", [6, 5]),
        game("Bulldogs", "2026-08-27"),
        game("Bulldogs", "2026-08-28"),
        game("Bulldogs", "2026-08-29"),
      ],
      skipped: ["8/30/2026 6:00 PM CT"],
    });
  });

  it("leaves a game's number that starts a name with no marker", () => {
    expect(
      read([
        "8/22/2026 Game 7 Baseball W 6-5",
        "8/23/2026 Game 2: Storm W 6-5",
        "8/24/2026 Game 1 vs. Storm",
        "8/25/2026 Game 1 Comets vs Rockets 4-2",
      ])
    ).toEqual({
      games: [
        game("Game 7 Baseball", "2026-08-22", [6, 5]),
        game("Storm", "2026-08-23", [6, 5]),
        game("Storm", "2026-08-24"),
        game("Rockets", "2026-08-25", [4, 2], "Comets"),
      ],
      skipped: [],
    });
  });

  it("reads a place after 'at' as part of the one name", () => {
    // Taken for two sides, it was a game between Storm and a team called Riverside Park, neither
    // of them the team whose schedule it is.
    expect(read(["8/22/2026 Storm at Riverside Park", "8/23/2026 Comets @ Rockets 6-5"])).toEqual({
      games: [
        game("Storm at Riverside Park", "2026-08-22"),
        game("Rockets", "2026-08-23", [6, 5], "Comets"),
      ],
      skipped: [],
    });
  });

  it("hands back a line with a day, a start and a result and no opponent", () => {
    // With the start passed over the day was the last thing left, and so the opponent.
    const lines = [
      "8/30/2026 6:00 PM W 6-5",
      "Aug 30 6:00 PM W 6-5",
      "Sat 30 6:00 PM W 6-5",
      "Sat 6:00 PM W 6-5",
    ];
    expect(read(["August 2026", ...lines])).toEqual({ games: [], skipped: lines });
    // Nor is the result's letter the opponent, nor the day of the month in a row's first cell, nor
    // a day written with dashes a division on a name.
    const rows = ["Sat,T 4-4,Diamond B,6 PM", "SAT 30,6-5", "9-12-26,T 4-4,Field 3"];
    for (const row of rows) {
      expect(read(["August 2026", row])).toEqual({ games: [], skipped: [row] });
    }
    // After a marker a number is a team's name.
    expect(read(["8/30/2026 vs. 316 W 6-5"])).toEqual({
      games: [game("316", "2026-08-30", [6, 5])],
      skipped: [],
    });
  });

  it("reads a line whose weekday has a comma before a day in numbers", () => {
    // The comma made two cells of it, the weekday was passed over, and one cell lays out no table:
    // every line of a schedule written this way was handed back as skipped.
    expect(
      read([
        "Sat, 9/19/2026 6:00 PM @ Wolves L11-3",
        "Sun, 9/20/2026 vs. Comets W 4-2",
        "Sat, 9/26/2026 Storm",
      ])
    ).toEqual({
      games: [
        game("Wolves", "2026-09-19", [3, 11]),
        game("Comets", "2026-09-20", [4, 2]),
        game("Storm", "2026-09-26"),
      ],
      skipped: [],
    });
  });

  it("lays a table out by a first row that has no day", () => {
    // An empty first cell is the day's; a weekday alone stands where the day would be; and a first
    // cell with its marker is the opponent, whatever follows it.
    expect(read(["\tStorm\tRiverside Park", "8/23/2026\tAmbush\tLegion Field"])).toEqual({
      games: [game("Storm"), game("Ambush", "2026-08-23")],
      skipped: [],
    });
    expect(read(["Sat\tStorm\tW 6-5", "8/23/2026\tAmbush\tL 2-3"])).toEqual({
      games: [game("Storm", undefined, [6, 5]), game("Ambush", "2026-08-23", [2, 3])],
      skipped: [],
    });
    expect(
      read(["Thu,vs. Velocirabbits,6 PM,3,,Away", "8/23/2026,@ Falcons,6:00 PM,6,6,Home"])
    ).toEqual({
      games: [game("Velocirabbits"), game("Falcons", "2026-08-23", [6, 6])],
      skipped: [],
    });
  });
});
