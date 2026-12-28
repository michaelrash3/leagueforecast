import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { buildShareUrl, buildShortShareUrl, type SharedSnapshot } from "./lib/share";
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

  /*
   * A second link, pasted over the address of the tab the first was opened in. Only the first of a
   * visit was asked about: the second stayed in the address with nothing said, and the season on
   * screen was still the first's.
   */
  it("asks about a second link followed in the same visit, kept or not", async () => {
    const user = userEvent.setup();
    const link = (names: [string, string]) =>
      buildShareUrl("https://example.com/", {
        v: 1,
        teams: [
          { id: "A", name: names[0] },
          { id: "B", name: names[1] },
        ],
        matchups: [{ id: "g1", date: "5/1", away: "A", home: "B" }],
        logs: {},
        settings: DEFAULT_SETTINGS,
      }).split("#")[1] ?? "";
    const follow = (hash: string) => {
      window.history.replaceState(null, "", `/#${hash}`);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    };
    window.history.replaceState(null, "", `/#${link(["Aces", "Bears"])}`);
    render(<App />);
    const first = await screen.findByRole("dialog", { name: "Open this shared season?" });
    await user.click(within(first).getByRole("button", { name: "Open it" }));
    await waitFor(() => expect(loadTeams().map((team) => team.name)).toEqual(["Aces", "Bears"]));
    expect(window.location.hash).toBe("");

    act(() => follow(link(["Comets", "Ducks"])));
    const second = await screen.findByRole("dialog", { name: "Load shared season snapshot?" });
    await user.click(within(second).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(window.location.hash).toBe(""));
    expect(loadTeams().map((team) => team.name)).toEqual(["Aces", "Bears"]);

    // And the same link again, after it was turned down, is a link followed again.
    act(() => follow(link(["Comets", "Ducks"])));
    const third = await screen.findByRole("dialog", { name: "Load shared season snapshot?" });
    await user.click(within(third).getByRole("button", { name: "Load snapshot" }));
    await waitFor(() => expect(loadTeams().map((team) => team.name)).toEqual(["Comets", "Ducks"]));
    expect(window.location.hash).toBe("");
  });
});

/*
 * The same two, for a link as it is written now: packed, and opened by the browser a moment after
 * the app has drawn. Cut short it is said and cleared like the plain one; whole, it is asked about.
 */
describe("a packed shared season link", () => {
  const season: SharedSnapshot = {
    v: 1,
    teams: [
      { id: "A", name: "Aces" },
      { id: "B", name: "Bears" },
    ],
    matchups: [{ id: "g1", date: "5/1", away: "A", home: "B" }],
    logs: {},
    settings: DEFAULT_SETTINGS,
  };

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

  it("cut short is said, and cleared from the address", async () => {
    const hash = (await buildShortShareUrl("https://example.com/", season)).split("#")[1] ?? "";
    expect(hash.startsWith("s=z1.")).toBe(true);
    window.history.replaceState(null, "", `/#${hash.slice(0, Math.floor(hash.length / 2))}`);

    render(<App />);

    expect(await screen.findByText(/shared season link could not be read/i)).toBeInTheDocument();
    expect(window.location.hash).toBe("");
    expect(screen.queryByText("Open this shared season?")).toBeNull();
  });

  it("whole is asked about and opens the season it carries", async () => {
    const user = userEvent.setup();
    const url = await buildShortShareUrl("https://example.com/", season);
    window.history.replaceState(null, "", `/#${url.split("#")[1] ?? ""}`);

    render(<App />);

    const asked = await screen.findByRole("dialog", { name: "Open this shared season?" });
    expect(asked).toHaveTextContent("2 teams · 1 games found in this link.");
    await user.click(within(asked).getByRole("button", { name: "Open it" }));
    await waitFor(() => expect(loadTeams().map((team) => team.name)).toEqual(["Aces", "Bears"]));
    expect(screen.queryByText(/shared season link could not be read/i)).toBeNull();
    expect(window.location.hash).toBe("");
  });
});
