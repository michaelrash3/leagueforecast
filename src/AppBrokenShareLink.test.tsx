import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { buildShareUrl } from "./lib/share";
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
});
