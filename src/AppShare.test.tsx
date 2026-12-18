import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { prefetchAllViews } from "./components/league/leagueViews";
import { packedShareIn, unpackSnapshot } from "./lib/share";
import { saveTeams } from "./lib/storage";

// League's views load on demand (2.1); loaded first here, so a tab is drawn as soon as it opens.
beforeAll(() => prefetchAllViews());

/**
 * "Share this season" copies a URL that carries the tab you are looking at. The command list is a
 * memo, so the copy it holds of `shareSeason` is only as fresh as that memo's dependencies: when
 * the list was memoised on the command history, the rows and the theme alone, switching tabs
 * invalidated none of them and the palette went on holding the closure built for the previous
 * tab. The URL then named the tab you had left. It self-corrected after any command ran, because
 * running one writes the history the memo did watch, which is exactly why it survived being
 * clicked through by hand.
 *
 * So this drives the real reproduction: change the tab from the tab bar, not from the palette,
 * and then share.
 */
/**
 * A keyboard used to reach the content by tabbing the mode tablist and then seven view tabs, on
 * every page. The link has to be first in the tab order, and has to point at something that can
 * take focus, or it moves the page without moving the caret.
 */
describe("the skip link", () => {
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
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The target was the main element itself while that was also the tab's panel; the panel is now
  // an element of its own inside main (`AppLandmark.test.tsx`), and is what the link lands on.
  it("is the first thing a Tab reaches, and points into main at something that can hold focus", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.tab();
    const link = screen.getByRole("link", { name: "Skip to main content" });
    expect(link).toHaveFocus();

    const target = document.querySelector(String(link.getAttribute("href")));
    expect(target?.closest("main")).not.toBeNull();
    expect(target).toHaveAttribute("tabindex", "-1");
  });

  it("follows the open tab, to that tab's panel inside main", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("tab", { name: "Standings" }));
    await user.tab();

    const link = screen.getByRole("link", { name: "Skip to main content" });
    expect(link).toHaveAttribute("href", "#panel-standings");
    const panel = document.querySelector("#panel-standings");
    expect(panel).toHaveAttribute("role", "tabpanel");
    expect(panel?.parentElement?.tagName).toBe("MAIN");
  });
});

describe("sharing the season after a tab change", () => {
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    window.localStorage.clear();
    // The header's Share button shows once a season has teams to share.
    saveTeams([
      { id: "A", name: "Aces" },
      { id: "B", name: "Bears" },
    ]);
    writeText.mockClear();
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
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * `userEvent.setup()` installs a clipboard stub of its own, so ours has to go in after it or it
   * is the one that gets replaced.
   */
  const setupWithClipboard = () => {
    const user = userEvent.setup();
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
      writable: true,
    });
    return user;
  };

  const sharedUrl = () => {
    expect(writeText).toHaveBeenCalledTimes(1);
    const url = writeText.mock.calls[0]?.[0];
    expect(typeof url).toBe("string");
    return new URLSearchParams(String(url).split("#")[1] ?? "");
  };

  it("copies a URL naming the tab now open, not the one left behind", async () => {
    const user = setupWithClipboard();
    render(<App />);

    // The app opens on Dashboard; move to Schedule the way a person does.
    await user.click(screen.getByRole("tab", { name: "Schedule" }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Schedule" })).toHaveAttribute("aria-selected", "true")
    );

    await user.click(screen.getByRole("button", { name: "Copy share URL for this season" }));

    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(sharedUrl().get("view")).toBe("games");
  });

  it("copies a URL naming the tab now open after a second tab change", async () => {
    const user = setupWithClipboard();
    render(<App />);

    await user.click(screen.getByRole("tab", { name: "Schedule" }));
    await user.click(screen.getByRole("tab", { name: "Standings" }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Standings" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
    );

    await user.click(screen.getByRole("button", { name: "Copy share URL for this season" }));

    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(sharedUrl().get("view")).toBe("standings");
  });

  /*
   * The link copied is the packed one (`share.ts`), which the browser takes a moment to make: the
   * button has to wait for it, and what lands on the clipboard has to open to the season shared.
   */
  it("copies a packed link that opens to the season on the page", async () => {
    const user = setupWithClipboard();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Copy share URL for this season" }));

    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const url = String(writeText.mock.calls[0]?.[0]);
    const payload = packedShareIn(`#${url.split("#")[1] ?? ""}`);
    expect(payload).not.toBeNull();
    expect((await unpackSnapshot(payload ?? ""))?.teams).toEqual([
      { id: "A", name: "Aces" },
      { id: "B", name: "Bears" },
    ]);
    expect(await screen.findByText(/Share URL copied/)).toBeInTheDocument();
  });

  it("says the copy failed, not that the season is too large, when the clipboard refuses", async () => {
    const user = setupWithClipboard();
    writeText.mockRejectedValueOnce(new Error("refused"));
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Copy share URL for this season" }));

    expect(await screen.findByText(/Could not copy automatically/)).toBeInTheDocument();
    expect(screen.queryByText(/too large for a share URL/)).toBeNull();
  });
});
