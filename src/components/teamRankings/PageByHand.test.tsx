import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadAgeGroups, loadScoutGames, loadScoutTeams } from "../../lib/teamRankingsStorage";
import { ageGroup, renderTeamRankings } from "../../test/teamRankingsHarness";

/*
 * A league kept without GameChanger had no way into Team Rankings: the empty page's "Set one up by
 * hand" opened a Setup with no form on it, and the Games tab, which takes a game typed, asked for
 * a page Setup could not make. Setup's "A page by hand" card is the way in, and this walks it from
 * an empty pool to a game between two clubs nobody pulled. The clock is pinned inside the 2027
 * squad year, the year the card opens on, so the walk reads the same on any day it is run.
 */
beforeAll(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-10-02T12:00:00"));
});
afterAll(() => vi.useRealTimers());

const byHand = () => {
  const card = screen.getByRole("heading", { name: "A page by hand" }).parentElement;
  if (!card) throw new Error("no card for a page made by hand");
  return within(card);
};

describe("an age page made by hand", () => {
  it("is made from an empty pool, and takes a game between clubs it names", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const harness = renderTeamRankings({ ageGroups: [], teams: [], games: [] });
    await user.click(screen.getByRole("button", { name: "Set one up by hand" }));

    await user.selectOptions(byHand().getByLabelText("Page age"), "10");
    await user.selectOptions(byHand().getByLabelText("Squad year"), "2027");
    await user.click(byHand().getByRole("button", { name: "Add 10U 2027" }));

    expect(loadAgeGroups()).toEqual([
      { id: "ag_10u_2027", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: [] },
    ]);
    expect(harness.toasts()).toContain("10U 2027 created. Add its games on the Games tab.");
    // Made, it is the page that age and year has, and the card will not make it twice.
    expect(byHand().getByRole("button", { name: "Add 10U 2027" })).toBeDisabled();
    expect(byHand().getByText("10U 2027 is a page already.")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Games" }));
    await user.type(screen.getByPlaceholderText("Team name"), "Owls");
    await user.type(screen.getByPlaceholderText("Opponent name"), "Wrens");
    await user.click(screen.getByRole("button", { name: "Add Game" }));

    expect(
      loadScoutTeams()
        .map((club) => club.name)
        .sort()
    ).toEqual(["Owls", "Wrens"]);
    expect(loadScoutGames().map((game) => game.ageGroupId)).toEqual(["ag_10u_2027"]);
  });

  it("is opened where the pool has a page already, so its games are not filed on that one", async () => {
    /*
     * The page open is the one the address names, and a page made beside it was only marked as
     * picked, which is read where the address names none. So the tabs stayed on 9U 2027 under a
     * toast naming 10U 2027, and the game typed next was filed on 9U. From an empty pool the new
     * page is the only one and opened by default, which is all the walk above could see.
     */
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const harness = renderTeamRankings({ ageGroups: [ageGroup(9, 2027)], teams: [], games: [] });
    await user.click(screen.getByRole("tab", { name: "Setup" }));
    await user.selectOptions(byHand().getByLabelText("Page age"), "10");
    await user.click(byHand().getByRole("button", { name: "Add 10U 2027" }));
    expect(harness.toasts()).toContain("10U 2027 created. Add its games on the Games tab.");
    expect(window.location.search).toContain("age=10");
    // Still on Setup, where it was made.
    expect(window.location.search).toContain("section=setup");

    await user.click(screen.getByRole("tab", { name: "Games" }));
    await user.type(screen.getByPlaceholderText("Team name"), "Owls");
    await user.type(screen.getByPlaceholderText("Opponent name"), "Wrens");
    await user.click(screen.getByRole("button", { name: "Add Game" }));
    expect(loadScoutGames().map((game) => game.ageGroupId)).toEqual(["ag_10u_2027"]);
  });

  it("opens on the squad year being played, and offers no page an age and year has", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderTeamRankings({ ageGroups: [ageGroup(9, 2027)], teams: [], games: [] });
    await user.click(screen.getByRole("tab", { name: "Setup" }));

    // 9U, the youngest ranked age, in 2027: the page this pool has.
    expect(byHand().getByLabelText("Page age")).toHaveValue("9");
    expect(byHand().getByLabelText("Squad year")).toHaveValue("2027");
    expect(byHand().getByRole("button", { name: "Add 9U 2027" })).toBeDisabled();
    expect(byHand().getByText("9U 2027 is a page already.")).toBeInTheDocument();

    await user.selectOptions(byHand().getByLabelText("Squad year"), "2028");
    expect(byHand().getByRole("button", { name: "Add 9U 2028" })).toBeEnabled();
  });
});
