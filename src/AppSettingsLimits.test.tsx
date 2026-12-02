import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { prefetchView } from "./components/league/leagueViews";
import { loadSettings, saveMatchups, saveTeams } from "./lib/storage";

/*
 * Settings' numbers as they are typed. A stored season is read with each held to its range
 * (`coerceSettings`); the page held them to nothing, so a Gold Cutoff of 0, -3 or 3.5 was kept and
 * the standings worked out from it until the next load put it right, and games a team had no upper
 * limit at all: five million of them froze the tab, since the forecast plays the games owed.
 */
beforeAll(() => Promise.all([prefetchView("dashboard"), prefetchView("settings")]));

describe("Settings' numbers as they are typed", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
      })
    );
    saveTeams(["Aces", "Bears", "Comets", "Ducks"].map((name) => ({ id: name[0] ?? name, name })));
    saveMatchups([{ id: "g1", date: "2026-10-01", away: "A", home: "B" }]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("are held to their ranges, on the page and in what is saved", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("tab", { name: "Settings" }));

    const cutoff = await screen.findByLabelText("Gold Cutoff");
    const typed = (field: HTMLElement, value: string) => {
      fireEvent.change(field, { target: { value } });
      return (field as HTMLInputElement).value;
    };
    expect(typed(cutoff, "0")).toBe("1");
    expect(typed(cutoff, "-3")).toBe("1");
    // No more places than there are teams: four here.
    expect(typed(cutoff, "99")).toBe("4");
    expect(typed(cutoff, "2.5")).toBe("3");
    expect(typed(cutoff, "2")).toBe("2");

    const perTeam = screen.getByLabelText("Regular Season Games / Team");
    expect(typed(perTeam, "5000000")).toBe("200");
    expect(typed(perTeam, "-1")).toBe("0");
    expect(typed(perTeam, "12")).toBe("12");

    expect(typed(screen.getByLabelText("Win Points"), "-2")).toBe("0");
    expect(typed(screen.getByLabelText("Tie Points"), "50")).toBe("10");
    expect(typed(screen.getByLabelText("Tie Points"), "0.5")).toBe("0.5");

    await waitFor(() =>
      expect(loadSettings()).toMatchObject({
        goldCutoff: 2,
        regularSeasonGamesPerTeam: 12,
        winPoints: 0,
        tiePoints: 0.5,
      })
    );
  });
});
