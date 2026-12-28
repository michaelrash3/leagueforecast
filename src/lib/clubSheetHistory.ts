/*
 * Back closes a sheet over the page, as it closes one in any app on a phone: a club's in Team
 * Rankings (`ClubSheet`) and a team's panel in League Standings (`TeamDrawer`). Opening one adds a
 * history entry marked `clubSheet`, and leaving that entry closes it.
 *
 * The entry is added as the sheet is opened, in the click, never from an effect: React's strict
 * mode mounts an effect twice in development, and an entry added and taken away again by it would
 * leave the history out of step with the sheet. A sheet closed by its own controls is shut at once
 * by the page, and the entry it added is then taken back with `history.back()`, whose popstate is
 * this module's own and is let pass; a sheet opened again before that lands is given its entry once
 * it has.
 *
 * The two pages hear the reader's Back differently, because only one of them has the sheet in its
 * address. A club's sheet is in no address, so it says how it shuts while it is on screen
 * (`holdClubSheet`). A team's panel is, as `?team=`: its entry is added under that address, and
 * League Standings follows the team an entry names on every Back and Forward, this module's own
 * excepted (`leavingClubSheet`).
 */

/** The key the sheet's history entry carries. */
export const CLUB_SHEET_MARK = "clubSheet";

const marked = (): boolean => {
  const state: unknown = window.history.state;
  return (
    typeof state === "object" &&
    state !== null &&
    (state as Record<string, unknown>)[CLUB_SHEET_MARK] === true
  );
};

const mark = (href: string = window.location.href): void => {
  const state: unknown = window.history.state;
  const kept = typeof state === "object" && state !== null ? state : {};
  window.history.pushState({ ...kept, [CLUB_SHEET_MARK]: true }, "", href);
};

/** The open sheet's way to shut, while one is open (`useClubSheetBack`). */
let shutOpen: (() => void) | null = null;
/** A `history.back()` of this module's own, not yet landed. */
let popping = false;
/** A sheet opened while that was on its way, whose entry is added once it lands. */
let markAfterPop = false;
/** The address that entry is added under, where the sheet has one of its own. */
let hrefAfterPop: string | undefined;
let listening = false;

const heard = (): void => {
  if (popping) {
    popping = false;
    if (markAfterPop) {
      markAfterPop = false;
      mark(hrefAfterPop);
    }
    return;
  }
  // Back (or Forward) by the reader: off the sheet's entry, the sheet closes.
  if (!marked()) shutOpen?.();
};

/*
 * Heard from the first entry added or taken back. Taking one back has to listen too: a page loaded
 * again on a sheet's entry has the entry and has added none, and its own `history.back()`, never
 * heard to land, was waited for by every sheet opened after it.
 */
const listen = (): void => {
  if (listening) return;
  listening = true;
  window.addEventListener("popstate", heard);
};

/**
 * Called as a sheet is opened from the page: adds the entry Back closes the sheet by, under `href`
 * where the sheet has an address of its own and the page's otherwise.
 *
 * On a sheet's entry already, with no sheet drawn (a page loaded again on a team's panel after the
 * season lost the team), none is added: the entry is this sheet's from here, and takes its address.
 */
export const markClubSheet = (href?: string): void => {
  if (typeof window === "undefined") return;
  listen();
  if (popping) {
    markAfterPop = true;
    hrefAfterPop = href;
  } else if (!marked()) mark(href);
  else if (href) window.history.replaceState(window.history.state, "", href);
};

/**
 * Called as the page shuts a sheet by its own controls (Close, Esc, the shade around it): the entry
 * it added is taken back, so Back then leaves the page as it would have before the sheet opened.
 *
 * A sheet opened and shut again while the last one's entry is still being taken back is owed no
 * entry: it was given one when that landed, over a page with no sheet on it.
 *
 * The entry is stepped back off, not removed: it stays ahead, and Forward lands on it. So it is
 * left without its mark, an entry like any other. With the mark kept, a team opened there was taken
 * to have its entry and its address was never written, and a page shutting whatever sheet is open,
 * with none open, stepped back a second time.
 */
export const leftClubSheet = (): void => {
  if (typeof window === "undefined") return;
  markAfterPop = false;
  if (popping || !marked()) return;
  listen();
  popping = true;
  const kept = window.history.state as Record<string, unknown>;
  window.history.replaceState({ ...kept, [CLUB_SHEET_MARK]: false }, "");
  window.history.back();
};

/**
 * Whether a `history.back()` of this module's own is still on its way: the page shut the sheet
 * itself, so a page that follows its history has nothing to follow in the popstate it lands with.
 */
export const leavingClubSheet = (): boolean => popping;

/** The sheet on screen says how it shuts, for as long as it is on screen. */
export const holdClubSheet = (shut: () => void): (() => void) => {
  shutOpen = shut;
  return () => {
    if (shutOpen === shut) shutOpen = null;
  };
};

/**
 * Only for tests: forgets a `history.back()` still on its way, the sheet held and that anything is
 * listened for, which is this module as a page loaded afresh has it.
 */
export const forgetClubSheetHistory = (): void => {
  popping = false;
  markAfterPop = false;
  hrefAfterPop = undefined;
  shutOpen = null;
  if (listening && typeof window !== "undefined") window.removeEventListener("popstate", heard);
  listening = false;
};
