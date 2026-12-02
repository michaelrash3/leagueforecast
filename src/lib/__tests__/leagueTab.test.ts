import { describe, expect, it } from "vitest";
import {
  FORECAST_SECTION_KEYS,
  forecastSectionFromSearch,
  searchWithForecastSection,
  searchWithTab,
  tabFromSearch,
} from "../leagueTab";

describe("tabFromSearch", () => {
  it("reads a tab the app has", () => {
    expect(tabFromSearch("?tab=standings")).toBe("standings");
    expect(tabFromSearch("?view=rankings&tab=model")).toBe("model");
  });

  it("ignores a missing tab, an unknown one, and a name off the object's prototype", () => {
    expect(tabFromSearch("")).toBeNull();
    expect(tabFromSearch("?tab=bracket")).toBeNull();
    expect(tabFromSearch("?tab=toString")).toBeNull();
  });
});

describe("searchWithTab", () => {
  it("writes the tab and keeps every other parameter", () => {
    expect(searchWithTab("?team=t3", "games")).toBe("?team=t3&tab=games");
    expect(searchWithTab("?tab=games", "model")).toBe("?tab=model");
  });

  it("leaves the Dashboard out of the address", () => {
    expect(searchWithTab("?tab=games", "dashboard")).toBe("");
    expect(searchWithTab("?team=t3&tab=games", "dashboard")).toBe("?team=t3");
  });

  it("round-trips every tab", () => {
    for (const tab of ["power", "standings", "teamStats", "games", "model", "quality"] as const) {
      expect(tabFromSearch(searchWithTab("", tab))).toBe(tab);
    }
  });
});

/*
 * The Forecast has five sections and showed one address for all of them: a reload came back to
 * Outlook, and nobody could be sent a link to the playoff machine.
 */
describe("the Forecast's section in the address", () => {
  it("reads a section the tab has, and no other", () => {
    expect(forecastSectionFromSearch("?tab=model&forecast=machine")).toBe("machine");
    expect(forecastSectionFromSearch("?forecast=brackets")).toBe("brackets");
    expect(forecastSectionFromSearch("")).toBeNull();
    expect(forecastSectionFromSearch("?forecast=toString")).toBeNull();
    expect(forecastSectionFromSearch("?forecast=Machine")).toBeNull();
  });

  it("writes the section beside the tab, and leaves Outlook out", () => {
    expect(searchWithForecastSection("?tab=model", "machine")).toBe("?tab=model&forecast=machine");
    expect(searchWithForecastSection("?tab=model&forecast=machine", "games")).toBe(
      "?tab=model&forecast=games"
    );
    expect(searchWithForecastSection("?tab=model&forecast=machine", "outlook")).toBe("?tab=model");
    expect(searchWithForecastSection("?forecast=season", "outlook")).toBe("");
  });

  it("round-trips every section", () => {
    for (const section of FORECAST_SECTION_KEYS) {
      expect(forecastSectionFromSearch(searchWithForecastSection("", section)) ?? "outlook").toBe(
        section
      );
    }
  });
});
