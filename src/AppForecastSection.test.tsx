import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { prefetchView } from "./components/league/leagueViews";
import { saveMatchups, saveTeams } from "./lib/storage";

/*
 * The Forecast tab shows one of five sections, and the address named only the tab. A reload came
 * back to Outlook from wherever the reader had been, and a parent could not be sent a link to the
 * playoff machine or the brackets. The section is in the address now, beside the tab.
 */
beforeAll(() => Promise.all([prefetchView("dashboard"), prefetchView("model")]));

describe("the Forecast's section in the address", () => {
  beforeEach(() => {
    window.localStorage.clear();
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
    saveMatchups([
      { id: "g1", date: "2026-10-01", away: "A", home: "B" },
      { id: "g2", date: "2026-10-01", away: "C", home: "D" },
    ]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  const pressed = (name: string) =>
    screen.getByRole("button", { name }).getAttribute("aria-pressed") === "true";

  it("opens on the section the address names", async () => {
    window.history.replaceState(null, "", "/?tab=model&forecast=machine");
    render(<App />);
    await screen.findByRole("navigation", { name: "Forecast sections" });
    expect(pressed("Playoff machine")).toBe(true);
    expect(pressed("Outlook")).toBe(false);
  });

  it("writes the section as it is picked, beside the tab, and leaves Outlook out", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/?tab=model");
    render(<App />);
    await screen.findByRole("navigation", { name: "Forecast sections" });
    expect(pressed("Outlook")).toBe(true);
    const entries = window.history.length;

    const param = (name: string) => new URLSearchParams(window.location.search).get(name);
    await user.click(screen.getByRole("button", { name: "Games" }));
    await waitFor(() => expect(param("forecast")).toBe("games"));
    expect(param("tab")).toBe("model");
    await user.click(screen.getByRole("button", { name: "Outlook" }));
    await waitFor(() => expect(param("forecast")).toBeNull());
    expect(param("tab")).toBe("model");
    // Replaced, never pushed: Back leaves the app as it did.
    expect(window.history.length).toBe(entries);
  });

  it("opens on Outlook for a section the address names that the app does not have", async () => {
    window.history.replaceState(null, "", "/?tab=model&forecast=nonsense");
    render(<App />);
    await screen.findByRole("navigation", { name: "Forecast sections" });
    expect(pressed("Outlook")).toBe(true);
  });
});
