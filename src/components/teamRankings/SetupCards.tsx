import { useState } from "react";
import {
  AGE_LEVELS,
  findAgeGroupForSeason,
  formatAgeGroupName,
  isRankedAgeLevel,
  MIN_RANKED_AGE_LEVEL,
  segmentOn,
  type AgeGroup,
  type AgeGroupSeason,
} from "../../lib/teamRankings";
import { todayIsoDay } from "../../lib/date";
import type { SeasonMeta } from "../../lib/storage";
import { button, card } from "../../styles/tokens";

/**
 * The cards of Setup about what Team Rankings is and which pages it has, shared by Team Rankings'
 * own Setup (`SetupSection`) and the live page's (`LiveSetup`).
 */

/** What Team Rankings is, beside League Standings. */
export function SetupIntroCard() {
  return (
    <div className={`${card} p-5`}>
      <h2 className="text-sm font-black uppercase tracking-wide text-slate-500 dark:text-slate-400">
        What Team Rankings is
      </h2>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        Separate from League Standings: log any team&apos;s scores as they come up in a tournament
        or another league, and see how everyone stacks up. An age group&apos;s whole League
        Standings schedule (every season you assign to it — Fall, Spring, whatever your club runs)
        is folded in automatically, no need to re-enter those — an upcoming league game shows its
        opponent here right away, and once it&apos;s scored in League Standings it counts here as a
        final result too. Each age group keeps to itself, so a 9U opponent never turns up while
        you&apos;re logging an 11U game; point an age group at last year&apos;s to carry that
        squad&apos;s opponents forward as it ages up. Marking a team &ldquo;mine&rdquo; is just a
        shortcut for the scouting report and for adding your own schedule ahead of time — it never
        changes how any team, including yours, is rated.
      </p>
    </div>
  );
}

/** Which pages exist that anything is attached to: a league season, or a page carried forward. */
export function AgeGroupsCard({
  ageGroups,
  seasons,
}: {
  ageGroups: readonly AgeGroup[];
  seasons: readonly SeasonMeta[];
}) {
  /*
   * The pages this card has anything to say about.
   *
   * A nationwide pull makes a page per age per squad year — twenty-two of them, and one league
   * season between the lot. The list was twenty-one rows of "No league season on this page" and a
   * single row that mattered, which is the opposite of what a list is for. Nothing is made
   * unreachable by leaving them out: the pages are where the rankings live and nothing here creates
   * or manages them, and a season is attached through the question above rather than from a row.
   *
   * Carried-forward pages stay, season or not — "continues 8U 2026" is a thing somebody chose, and
   * the only place it is written down.
   */
  const worthListing = ageGroups.filter(
    (group) => group.seasonIds.length > 0 || group.continuesFromId
  );
  return (
    <div className={`${card} p-5`}>
      <h2 className="text-sm font-black uppercase tracking-wide text-slate-500 dark:text-slate-400">
        Age groups
      </h2>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        GameChanger makes these: a 9U schedule lands on the 9U page, and answering the question
        above puts your league season on one. A page for a league you keep without GameChanger is
        made by hand, below.
      </p>
      {ageGroups.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
          None yet. Pull a team list from GameChanger and the pages make themselves, or make one by
          hand below.
        </p>
      ) : worthListing.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
          {ageGroups.length} page{ageGroups.length === 1 ? "" : "s"}, none with a league season on
          it. Answer the question above to put one somewhere.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
          {worthListing.map((group) => (
            <li key={group.id} className="flex flex-wrap items-baseline gap-2 py-2 text-sm">
              <span className="font-bold text-slate-950 dark:text-white">{group.name}</span>
              <span className="text-slate-500 dark:text-slate-400">
                {group.seasonIds.length
                  ? group.seasonIds
                      .map((id) => seasons.find((s) => s.id === id)?.name ?? id)
                      .join(", ")
                  : "No league season on this page"}
                {group.continuesFromId
                  ? ` · continues ${
                      ageGroups.find((g) => g.id === group.continuesFromId)?.name ??
                      "an age group that no longer exists"
                    }`
                  : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      {worthListing.length > 0 && worthListing.length < ageGroups.length && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          and {ageGroups.length - worthListing.length} more with no league season and nothing
          carried forward. They are still pages — this card only has something to say about the ones
          above.
        </p>
      )}
    </div>
  );
}

/**
 * Makes a page by hand: an age in a squad year, with nothing on it.
 *
 * The pages came only with a GameChanger pull or with a League Standings season put on one, so a
 * league kept without either had no way in. The empty page's own button, "Set one up by hand", led
 * to a Setup with no form on it, and the Games tab, which takes a game typed or a schedule pasted,
 * sent the reader back to Setup for a page it could not make. This is that form. The page it makes
 * is like any other: its games are typed or pasted on the Games tab, and its clubs are made as
 * those games name them.
 */
export function AddPageCard({
  ageGroups,
  yearOptions,
  onAdd,
}: {
  ageGroups: readonly AgeGroup[];
  yearOptions: readonly number[];
  /** Makes the page for this age and squad year. */
  onAdd: (season: AgeGroupSeason) => void;
}) {
  const [draft, setDraft] = useState<AgeGroupSeason | null>(null);
  // Opens on the squad year being played where the picker offers it, as a league season's row does.
  const playing = segmentOn(todayIsoDay()).year;
  const season = draft ?? {
    ageLevel: MIN_RANKED_AGE_LEVEL,
    year: yearOptions.includes(playing) ? playing : (yearOptions[0] ?? playing),
  };
  const name = formatAgeGroupName(season.ageLevel, season.year);
  const held = findAgeGroupForSeason(season, [...ageGroups]);
  const patch = (next: Partial<AgeGroupSeason>) => setDraft({ ...season, ...next });
  const field =
    "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-800 dark:bg-slate-900";
  const label = "text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400";
  return (
    <div className={`${card} p-5`}>
      <h2 className="text-sm font-black uppercase tracking-wide text-slate-500 dark:text-slate-400">
        A page by hand
      </h2>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        For a league you keep without GameChanger. Make the page for its age and squad year, then
        type its games, or paste its schedule, on the Games tab: each club is made the first time a
        game names it.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3 text-sm">
        <span className="flex flex-col gap-1">
          {/* "Page age", not "Age": the league seasons card above has an "Age" of its own. */}
          <label className={label} htmlFor="page-add-age">
            Page age
          </label>
          <select
            id="page-add-age"
            value={season.ageLevel}
            onChange={(event) => patch({ ageLevel: Number(event.target.value) })}
            className={field}
          >
            {AGE_LEVELS.map((level) => (
              <option key={level} value={level}>
                {level}U{isRankedAgeLevel(level) ? "" : " (not ranked)"}
              </option>
            ))}
          </select>
        </span>
        <span className="flex flex-col gap-1">
          <label className={label} htmlFor="page-add-year">
            Squad year
          </label>
          <select
            id="page-add-year"
            value={season.year}
            onChange={(event) => patch({ year: Number(event.target.value) })}
            className={field}
          >
            {yearOptions.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </span>
        <button
          type="button"
          disabled={held !== undefined}
          aria-describedby={held ? "page-add-held" : undefined}
          onClick={() => onAdd(season)}
          className={button.primary}
        >
          Add {name}
        </button>
      </div>
      {held && (
        <p id="page-add-held" className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          {held.name} is a page already.
        </p>
      )}
    </div>
  );
}
