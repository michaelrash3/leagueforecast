import type { ActiveShareView } from "./types";

/** The League view in the address bar, so a reload or an update comes back to the same tab. */
export const TAB_PARAM = "tab";

/*
 * A record rather than a list so that a view added to the union and forgotten here is a type error
 * rather than a tab the address bar cannot hold. The value is unused; the keys are the point.
 */
const TABS: Record<ActiveShareView, true> = {
  dashboard: true,
  power: true,
  standings: true,
  teamStats: true,
  games: true,
  model: true,
  quality: true,
  settings: true,
};

const isTab = (value: string): value is ActiveShareView =>
  Object.prototype.hasOwnProperty.call(TABS, value);

/** The tab a search string names, or null for none or for one this build does not know. */
export const tabFromSearch = (search: string): ActiveShareView | null => {
  const value = new URLSearchParams(search).get(TAB_PARAM);
  return value !== null && isTab(value) ? value : null;
};

/**
 * The search string with this tab in it. The Dashboard is where the app opens anyway, so it is
 * left out rather than written, and a plain address stays plain. Every other parameter is kept:
 * Team Rankings' page and a `?team=` link sit alongside it.
 */
export const searchWithTab = (search: string, tab: ActiveShareView): string => {
  const params = new URLSearchParams(search);
  if (tab === "dashboard") params.delete(TAB_PARAM);
  else params.set(TAB_PARAM, tab);
  const next = params.toString();
  return next ? `?${next}` : "";
};

/**
 * The Forecast's section in the address bar, beside its tab. The tab has five sections and showed
 * one address for all of them, so a reload came back to Outlook from wherever the reader had been,
 * and nobody could be sent a link to the playoff machine or the brackets.
 */
export const FORECAST_PARAM = "forecast";

/** The Forecast's sections, by the names the address uses for them. */
export const FORECAST_SECTION_KEYS = ["outlook", "brackets", "machine", "games", "season"] as const;
export type ForecastSectionKey = (typeof FORECAST_SECTION_KEYS)[number];

/** The section a search string names, or null for none or for one this build does not know. */
export const forecastSectionFromSearch = (search: string): ForecastSectionKey | null => {
  const value = new URLSearchParams(search).get(FORECAST_PARAM);
  return FORECAST_SECTION_KEYS.find((key) => key === value) ?? null;
};

/**
 * The search string with this section in it. Outlook is where the tab opens anyway, so it is left
 * out, as the Dashboard is of the tab; every other parameter is kept.
 */
export const searchWithForecastSection = (search: string, section: ForecastSectionKey): string => {
  const params = new URLSearchParams(search);
  if (section === "outlook") params.delete(FORECAST_PARAM);
  else params.set(FORECAST_PARAM, section);
  const next = params.toString();
  return next ? `?${next}` : "";
};
