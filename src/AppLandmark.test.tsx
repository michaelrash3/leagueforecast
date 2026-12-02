import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { prefetchView } from "./components/league/leagueViews";
import { saveMatchups, saveTeams } from "./lib/storage";

/*
 * League Standings' page has a main landmark, and the tab's panel is inside it. One element was
 * both: a role given to `main` replaces the one it has, so there was no main landmark at all for
 * a screen reader to jump to, which an accessibility check reported on every League tab.
 */
beforeAll(() => prefetchView("dashboard"));

describe("League Standings' landmarks", () => {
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
    saveTeams([
      { id: "A", name: "Aces" },
      { id: "B", name: "Bears" },
    ]);
    saveMatchups([{ id: "g1", date: "2026-10-01", away: "A", home: "B" }]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("has one main landmark, with the open tab's panel inside it", async () => {
    render(<App />);
    await screen.findByRole("tab", { name: "Standings" });
    const mains = screen.getAllByRole("main");
    expect(mains).toHaveLength(1);
    const panel = within(mains[0]!).getByRole("tabpanel", { name: "Dashboard" });
    // Where "Skip to main content" lands, and it can take the focus.
    expect(panel).toHaveAttribute("id", "panel-dashboard");
    expect(panel).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute(
      "href",
      "#panel-dashboard"
    );
  });
});
