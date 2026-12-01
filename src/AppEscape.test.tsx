import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { prefetchView } from "./components/league/leagueViews";
import { saveMatchups, saveTeams } from "./lib/storage";

/*
 * Escape and "?" as a keyboard sends them: to whatever has focus, which with a dialog open is
 * something inside it, since the focus trap holds it there. Each dialog keeps its keys from the
 * shortcuts behind it, and used to keep Escape from its own listener on `window` the same way; a
 * test that dispatched the key on `window` never met that. These press the keys through the page.
 */
beforeAll(() => Promise.all([prefetchView("dashboard"), prefetchView("standings")]));

describe("the keyboard, over League Standings", () => {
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

  it("closes a team's panel on Escape, with focus inside it", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/?team=A");
    render(<App />);
    const panel = await screen.findByRole("dialog");
    expect(within(panel).getByRole("heading", { name: "Aces" })).toBeInTheDocument();
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes the comparison on Escape, with focus inside it", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/?team=A");
    render(<App />);
    const panel = await screen.findByRole("dialog");
    await user.click(within(panel).getByRole("button", { name: "Compare" }));
    const comparison = await screen.findByRole("dialog", { name: /Aces\s+vs\s+Bears/ });
    await waitFor(() => expect(comparison.contains(document.activeElement)).toBe(true));

    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /Aces\s+vs\s+Bears/ })).toBeNull()
    );
  });

  it('opens the shortcut sheet on "?" as a US keyboard types it, and closes it on Escape', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("tab", { name: "Standings" });

    await user.keyboard("{Shift>}?{/Shift}");

    const sheet = await screen.findByRole("dialog", { name: "Keyboard Shortcuts" });
    await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true));
    // "d" changes the theme from the page; over the sheet it is the sheet's, and does nothing.
    const dark = document.documentElement.classList.contains("dark");
    await user.keyboard("d");
    expect(document.documentElement.classList.contains("dark")).toBe(dark);

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
