import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { buildShareUrl, buildShortShareUrl, type SharedSnapshot } from "../lib/share";
import { DEFAULT_SETTINGS } from "../lib/types";
import { useUrlSnapshot } from "./useUrlState";

/*
 * A shared season read off the address. A plain link is read as the hook mounts; a packed one is
 * unpacked by the browser and arrives a moment later, as a season or as a link that cannot be read.
 */

const season: SharedSnapshot = {
  v: 1,
  teams: [
    { id: "A", name: "Aces" },
    { id: "B", name: "Bears" },
  ],
  matchups: [{ id: "g1", date: "5/1", away: "A", home: "B" }],
  logs: {},
  settings: { ...DEFAULT_SETTINGS },
};

const hashOf = (url: string) => `#${url.split("#")[1] ?? ""}`;
const packedHash = async (ui = {}) =>
  hashOf(await buildShortShareUrl("https://example.com/", season, ui));
const open = (hash: string) => window.history.replaceState(null, "", `/${hash}`);
const follow = (hash: string) =>
  act(() => {
    open(hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });

afterEach(() => window.history.replaceState(null, "", "/"));

describe("a shared season in the address", () => {
  it("is read at once from a plain link", () => {
    open(hashOf(buildShareUrl("https://example.com/", season, { view: "games" })));
    const { result } = renderHook(() => useUrlSnapshot());
    expect(result.current.snapshot).toEqual(season);
    expect(result.current.uiState).toEqual({ view: "games" });
    expect(result.current.unreadable).toBe(false);
  });

  it("arrives a moment later from a packed link, with its tab and team", async () => {
    const hash = await packedHash({ view: "games", teamId: "A" });
    expect(hash.startsWith("#s=z1.")).toBe(true);
    open(hash);
    const { result } = renderHook(() => useUrlSnapshot());
    // Not yet a season, and not a broken link either.
    expect(result.current.snapshot).toBeNull();
    expect(result.current.unreadable).toBe(false);
    expect(result.current.uiState).toEqual({ view: "games", teamId: "A" });
    await waitFor(() => expect(result.current.snapshot).toEqual(season));
    expect(result.current.unreadable).toBe(false);
  });

  it("is said to be unreadable when a packed link was cut short", async () => {
    const hash = await packedHash();
    open(hash.slice(0, Math.floor(hash.length / 2)));
    const { result } = renderHook(() => useUrlSnapshot());
    await waitFor(() => expect(result.current.unreadable).toBe(true));
    expect(result.current.snapshot).toBeNull();
  });

  it("is opened from a packed link followed while the app is open", async () => {
    const { result } = renderHook(() => useUrlSnapshot());
    expect(result.current.snapshot).toBeNull();
    follow(await packedHash({ view: "standings" }));
    await waitFor(() => expect(result.current.snapshot).toEqual(season));
    expect(result.current.uiState).toEqual({ view: "standings" });
  });

  /*
   * The answer comes after the question, and the address may have moved on by then: cleared, or
   * onto another link. A late answer for the old one must not bring its season back.
   */
  it("does not come back after it was cleared while being unpacked", async () => {
    open(await packedHash());
    const { result } = renderHook(() => useUrlSnapshot());
    act(() => result.current.clear());
    expect(window.location.hash).toBe("");
    // Unpacking this link takes a few milliseconds (measured: one to eight); this is well past it.
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(result.current.snapshot).toBeNull();
    expect(result.current.unreadable).toBe(false);
  });
});
