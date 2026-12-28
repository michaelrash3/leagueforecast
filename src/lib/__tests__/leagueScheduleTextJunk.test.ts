import { describe, expect, it } from "vitest";
import { parseLeagueSchedule, type LeaguePasteRow } from "../leagueScheduleText";

/**
 * What a league's site prints after a game beside its two sides, which used to stay on the second
 * side and so named a team the league does not have: the score had to end the line to be read.
 * Squad year 2027 is Fall 2026 and Spring 2027; the clock is set mid-fall.
 */
const SQUAD = 2027;
const TODAY = "2026-10-26";
const read = (lines: string[]) => parseLeagueSchedule(lines.join("\n"), SQUAD, TODAY);
const row = (
  away: string,
  home: string,
  runs?: [number, number],
  guessed?: true
): LeaguePasteRow => ({
  date: "9/12",
  away,
  home,
  ...(runs ? { awayRuns: runs[0], homeRuns: runs[1] } : {}),
  ...(guessed ? { guessed } : {}),
});

describe("a league paste's asides are never a team", () => {
  it.each<[string, string, LeaguePasteRow]>([
    ["a status in brackets", "9/12 Comets vs Rockets 7-7 (F/8)", row("Rockets", "Comets", [7, 7])],
    ["Final in brackets", "9/12 Comets @ Rockets 6-5 (Final)", row("Comets", "Rockets", [6, 5])],
    ["the innings on Final", "9/12 Comets @ Rockets Final/6", row("Comets", "Rockets")],
    [
      "the innings after the status",
      "Sat 9/12 Comets @ Rockets 6-5 Final (8 inn)",
      row("Comets", "Rockets", [6, 5]),
    ],
    ["a doubleheader in brackets", "9/12 Comets vs Rockets (DH)", row("Rockets", "Comets")],
    ["a bare DH", "9/12 Comets @ Rockets DH", row("Comets", "Rockets")],
    ["the game's number after", "9/12 Comets vs Rockets Game 2", row("Rockets", "Comets")],
    ["the game's number in brackets", "9/12 Comets @ Rockets (G2)", row("Comets", "Rockets")],
    ["the game's number before", "9/12 Game 1 Comets @ Rockets", row("Comets", "Rockets")],
    ["Tie after a level score", "9/12 Comets vs Rockets 6-6 Tie", row("Rockets", "Comets", [6, 6])],
    ["a tie's letter", "9/12 Comets vs Rockets T 6-6", row("Rockets", "Comets", [6, 6])],
    ["each side's record", "9/12 Comets (2-1) @ Rockets (1-2-0)", row("Comets", "Rockets")],
    ["each side's seed", "9/12 #3 Comets @ #6 Rockets", row("Comets", "Rockets")],
    [
      "a status on the score in its cell",
      "9/12,Comets,Rockets,6-5 (F/6)",
      row("Comets", "Rockets", [6, 5], true),
    ],
    [
      "the game's number in a cell",
      "9/12,1,Comets,Rockets,6,5",
      row("Comets", "Rockets", [6, 5], true),
    ],
    [
      "a doubleheader's label in a cell",
      "9/12,DH,Comets,Rockets",
      row("Comets", "Rockets", undefined, true),
    ],
    [
      "the game's label in a cell",
      "9/12,Game 1,Comets,Rockets",
      row("Comets", "Rockets", undefined, true),
    ],
  ])("%s", (_name, line, game) => {
    expect(read([line])).toEqual({ rows: [game], skipped: [] });
  });

  it.each<[string, string]>([
    ["a win's letter, which two sides cannot share", "9/12 Comets @ Rockets W 6-5"],
    ["a loss's letter", "9/12 Comets @ Rockets L 6-5"],
    ["a tie's letter on two different numbers", "9/12 Comets vs Rockets T 6-5"],
    ["Tie on two different numbers", "9/12 Comets vs Rockets 6-5 Tie"],
    ["a result with more after it", "9/12 Comets @ Rockets 6-5 OT"],
    ["two seeds and no names", "9/12 #1 @ #4"],
    ["a bracket's slot after a game's number", "9/12 Game 5 Winner @ Comets"],
  ])("hands back %s as skipped", (_name, line) => {
    expect(read([line])).toEqual({ rows: [], skipped: [line] });
  });

  it("leaves what is part of a name", () => {
    // Two age spans in brackets, a coach's name in brackets, a colour, and a squad's number.
    expect(
      read([
        "9/12 Falcons (9-10) @ Wolves (9-10)",
        "9/12 Heat (Ealey) @ Heat (Smith)",
        "9/12 Comets @ Rockets Blue",
        "9/12 Team 1 @ Team 2",
      ])
    ).toEqual({
      rows: [
        row("Falcons (9-10)", "Wolves (9-10)"),
        row("Heat (Ealey)", "Heat (Smith)"),
        row("Comets", "Rockets Blue"),
        row("Team 1", "Team 2"),
      ],
      skipped: [],
    });
  });
});

describe("a league paste's names are not taken for its asides", () => {
  it.each<[string, string, LeaguePasteRow]>([
    [
      "a division three ages wide",
      "9/12 Smithtown 10-12 All Stars @ Rockets 6-5",
      row("Smithtown 10-12 All Stars", "Rockets", [6, 5]),
    ],
    [
      "a teenage division",
      "9/12 Comets @ Babe Ruth 13-15 Blue",
      row("Comets", "Babe Ruth 13-15 Blue"),
    ],
  ])("keeps %s on a side's name", (_name, line, expected) => {
    // Each was a score left in a name, and its line was handed back as skipped.
    expect(read([line])).toEqual({ rows: [expected], skipped: [] });
  });

  it("reads the game the reviewer's paste holds", () => {
    expect(
      parseLeagueSchedule("4/10 Smithtown 10-12 All Stars @ Rockets 6-5", SQUAD, "2027-03-01").rows
    ).toHaveLength(1);
  });

  it("keeps a score from its own cell off the home side's name", () => {
    // Where the away side ends in its division, the score after the home side was taken for the
    // home side's own and put back on it: a team called "Storm 6-5", and a game with no result.
    expect(read(["Date,Game,Score", "9/12,Cal Ripken 13-15 at Storm,6-5 (F/6)"])).toEqual({
      rows: [row("Cal Ripken 13-15", "Storm", [6, 5])],
      skipped: [],
    });
  });
});
