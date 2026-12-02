import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { buildShareUrl } from "./lib/share";
import { loadTeams } from "./lib/storage";
import { DEFAULT_SETTINGS } from "./lib/types";

/*
 * A shared season's link cut short on the way. It decodes to nothing, and the app opened on its
 * start screen with the broken link still in the address and nothing to say a link had been
 * followed. It says so now, and takes the link out of the address.
 */
describe("a shared season link that cannot be read", () => {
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
    window.history.replaceState(null, "", "/");
  });

  it("is said, and cleared from the address", async () => {
    const url = buildShareUrl("https://example.com/", {
      v: 1,
      teams: [
        { id: "A", name: "Aces" },
        { id: "B", name: "Bears" },
      ],
      matchups: [{ id: "g1", date: "5/1", away: "A", home: "B" }],
      logs: {},
      settings: DEFAULT_SETTINGS,
    });
    const hash = url.split("#")[1] ?? "";
    window.history.replaceState(null, "", `/#${hash.slice(0, Math.floor(hash.length / 2))}`);

    render(<App />);

    expect(await screen.findByText(/shared season link could not be read/i)).toBeInTheDocument();
    expect(window.location.hash).toBe("");
    // And no question about loading a season that is not there.
    expect(screen.queryByText("Load shared season snapshot?")).toBeNull();
  });

  /*
   * A whole link, opened where there is no season. It asked "Replace your current local data?",
   * which reads as a warning about data the reader does not have.
   */
  it("opens a whole link in an empty browser without a warning about data that is not there", async () => {
    const user = userEvent.setup();
    const url = buildShareUrl("https://example.com/", {
      v: 1,
      teams: [
        { id: "A", name: "Aces" },
        { id: "B", name: "Bears" },
      ],
      matchups: [{ id: "g1", date: "5/1", away: "A", home: "B" }],
      logs: {},
      settings: DEFAULT_SETTINGS,
    });
    window.history.replaceState(null, "", `/#${url.split("#")[1] ?? ""}`);

    render(<App />);

    const asked = await screen.findByRole("dialog", { name: "Open this shared season?" });
    expect(asked).toHaveTextContent("2 teams · 1 games found in this link.");
    expect(asked).toHaveTextContent("nothing is replaced");
    expect(asked).not.toHaveTextContent(/Replace your current/);
    await user.click(within(asked).getByRole("button", { name: "Open it" }));
    await waitFor(() => expect(loadTeams().map((team) => team.name)).toEqual(["Aces", "Bears"]));
  });
});
