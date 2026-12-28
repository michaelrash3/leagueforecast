import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { prefetchView } from "./components/league/leagueViews";
import { CLUB_SHEET_MARK, forgetClubSheetHistory } from "./lib/clubSheetHistory";
import { saveMatchups, saveTeams } from "./lib/storage";

/*
 * Back closes the League team panel, as it closes a club's sheet in Team Rankings and by the same
 * entry (`clubSheetHistory.ts`). On a phone Back is how a sheet is put away, and here it left the
 * app with the panel still open.
 *
 * Every test starts two entries deep, on the app over an entry of the test's own, so "Back leaves
 * the page" can be seen: it lands on `?before=1`.
 */
beforeAll(() => Promise.all([prefetchView("dashboard"), prefetchView("standings")]));

const marked = () =>
  (window.history.state as Record<string, unknown> | null)?.[CLUB_SHEET_MARK] === true;

/** Waits for a `history.back()` to land, which jsdom does a task later. */
const settled = () => act(() => new Promise<void>((done) => setTimeout(done, 30)));

const back = async () => {
  act(() => window.history.back());
  await settled();
};

const panel = () => screen.queryByRole("dialog");

const openFromStandings = async (name: string) => {
  const links = await screen.findAllByRole("link", { name: `View stats for ${name}` });
  const link = links[0];
  if (!link) throw new Error(`No link for ${name}`);
  await userEvent.click(link);
  const drawn = await screen.findByRole("dialog");
  expect(within(drawn).getByRole("heading", { name })).toBeInTheDocument();
  return drawn;
};

describe("Back, over the League team panel", () => {
  beforeEach(() => {
    window.localStorage.clear();
    forgetClubSheetHistory();
    window.history.replaceState(null, "", "/?before=1");
    window.history.pushState(null, "", "/?tab=standings&view=league");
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
    saveMatchups([{ id: "g1", date: "10/1", away: "A", home: "B" }]);
  });

  afterEach(async () => {
    await settled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("closes the panel, and Forward opens it again", async () => {
    render(<App />);
    await openFromStandings("Aces");
    expect(window.location.search).toBe("?tab=standings&view=league&team=A");
    expect(marked()).toBe(true);

    await back();
    expect(panel()).toBeNull();
    expect(window.location.search).toBe("?tab=standings&view=league");
    expect(marked()).toBe(false);

    act(() => window.history.forward());
    await settled();
    expect(
      within(await screen.findByRole("dialog")).getByRole("heading", { name: "Aces" })
    ).toBeInTheDocument();

    // And with no panel open, Back leaves the page as it always did.
    await back();
    expect(panel()).toBeNull();
    await back();
    expect(window.location.search).toBe("?before=1");
  });

  it("leaves no entry behind a panel closed by its own button", async () => {
    render(<App />);
    const drawn = await openFromStandings("Aces");
    await userEvent.click(within(drawn).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(panel()).toBeNull());
    await settled();
    expect(window.location.search).toBe("?tab=standings&view=league");
    expect(marked()).toBe(false);

    await back();
    expect(window.location.search).toBe("?before=1");
  });

  it("closes a panel the page was loaded again on, by Back and by its own button", async () => {
    const first = render(<App />);
    await openFromStandings("Aces");
    // A reload: the page afresh, on the entry the panel added, which a browser keeps as it was.
    first.unmount();
    forgetClubSheetHistory();
    const second = render(<App />);
    expect(
      within(await screen.findByRole("dialog")).getByRole("heading", { name: "Aces" })
    ).toBeInTheDocument();
    expect(marked()).toBe(true);
    await back();
    expect(panel()).toBeNull();
    expect(window.location.search).toBe("?tab=standings&view=league");

    // Loaded again on it once more, and shut by Close: the entry is taken back, and the next
    // panel opened is given one of its own.
    act(() => window.history.forward());
    await settled();
    second.unmount();
    forgetClubSheetHistory();
    render(<App />);
    const drawn = await screen.findByRole("dialog");
    await userEvent.click(within(drawn).getByRole("button", { name: "Close" }));
    await settled();
    expect(panel()).toBeNull();
    expect(window.location.search).toBe("?tab=standings&view=league");
    expect(marked()).toBe(false);
    await openFromStandings("Bears");
    expect(marked()).toBe(true);
    expect(window.location.search).toBe("?tab=standings&view=league&team=B");
    await back();
    expect(panel()).toBeNull();
    await back();
    expect(window.location.search).toBe("?before=1");
  });

  it("adds no entry to a panel a link opened, which Back leaves as it left the link", async () => {
    window.history.replaceState(null, "", "/?tab=standings&view=league&team=A");
    render(<App />);
    const drawn = await screen.findByRole("dialog");
    expect(marked()).toBe(false);
    await userEvent.click(within(drawn).getByRole("button", { name: "Close" }));
    await settled();
    expect(panel()).toBeNull();
    expect(window.location.search).toBe("?tab=standings&view=league");

    await back();
    expect(window.location.search).toBe("?before=1");
  });

  it("keeps a team opened before the last panel's own Back has landed, under its address", async () => {
    render(<App />);
    const drawn = await openFromStandings("Aces");
    const bears = screen.getAllByRole("link", { name: "View stats for Bears", hidden: true })[0];
    if (!bears) throw new Error("No link for Bears");
    act(() => {
      within(drawn).getByRole("button", { name: "Close" }).click();
      bears.click();
    });
    await settled();
    expect(
      within(await screen.findByRole("dialog")).getByRole("heading", { name: "Bears" })
    ).toBeInTheDocument();
    expect(window.location.search).toBe("?tab=standings&view=league&team=B");
    expect(marked()).toBe(true);

    await back();
    expect(panel()).toBeNull();
    await back();
    expect(window.location.search).toBe("?before=1");
  });

  /*
   * An address can name a team and draw no panel: a link to one the season no longer has, or has
   * not yet. Whether a team opened then is owed an entry was asked of the address, which named a
   * team, so it was written over the entry in place and Back left the app with the panel open.
   */
  it("adds an entry under a panel opened over an address naming a team the season has not", async () => {
    window.history.replaceState(null, "", "/?tab=standings&view=league&team=GONE");
    render(<App />);
    await screen.findAllByRole("link", { name: "View stats for Aces" });
    expect(panel()).toBeNull();

    await openFromStandings("Aces");
    expect(window.location.search).toBe("?tab=standings&view=league&team=A");
    expect(marked()).toBe(true);
    await back();
    expect(panel()).toBeNull();
    expect(window.location.search).toBe("?tab=standings&view=league&team=GONE");
    await back();
    expect(window.location.search).toBe("?before=1");
  });

  /*
   * Close takes the team out of the panel's entry and steps back off it, which leaves that entry
   * ahead, and Forward lands on it. It kept the panel's mark, so the next team opened there was
   * taken to have its entry already and nothing wrote its address: the panel showed Bears over
   * "?tab=standings&view=league", and a reload dropped it. The entry is left unmarked now, an
   * entry like any other, and the team opened on it adds its own.
   */
  it("gives a team opened after Close and Forward its address, and Back closes it", async () => {
    render(<App />);
    const drawn = await openFromStandings("Aces");
    await userEvent.click(within(drawn).getByRole("button", { name: "Close" }));
    await settled();
    act(() => window.history.forward());
    await settled();
    expect(panel()).toBeNull();
    expect(marked()).toBe(false);

    await openFromStandings("Bears");
    expect(window.location.search).toBe("?tab=standings&view=league&team=B");
    expect(marked()).toBe(true);
    await back();
    expect(panel()).toBeNull();
    expect(window.location.search).toBe("?tab=standings&view=league");
  });

  it("writes a team over the panel's entry of a page loaded again on it, its own team gone", async () => {
    const first = render(<App />);
    await openFromStandings("Aces");
    // A reload on the panel's entry, by when the season has lost the team it names.
    first.unmount();
    forgetClubSheetHistory();
    saveTeams([
      { id: "B", name: "Bears" },
      { id: "C", name: "Cubs" },
    ]);
    saveMatchups([{ id: "g1", date: "10/1", away: "C", home: "B" }]);
    render(<App />);
    await screen.findAllByRole("link", { name: "View stats for Bears" });
    expect(panel()).toBeNull();
    expect(marked()).toBe(true);

    await openFromStandings("Bears");
    expect(window.location.search).toBe("?tab=standings&view=league&team=B");
    await back();
    expect(panel()).toBeNull();
    expect(window.location.search).toBe("?tab=standings&view=league");
    await back();
    expect(window.location.search).toBe("?before=1");
  });
});
