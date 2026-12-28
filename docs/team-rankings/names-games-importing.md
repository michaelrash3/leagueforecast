# Names, the Games tab and importing

_Part of the design documents; the map is in the repository's [README](../../README.md)._

## Names

Age levels are stripped everywhere: "South Lexington Red 9u" is stored as "South
Lexington Red". The age level is already carried by the age group, and keeping it
in the name would split one club into a new team every year as it plays up. A
bracket comes off as one thing, separator included — "Premier Ohio Lopez 9U/10U" is
stored as "Premier Ohio Lopez", not as "Premier Ohio Lopez /" — because the level
was read off the whole bracket, so the name has to lose the whole bracket. A club
pulled before that rule existed is found by its GameChanger id rather than by its
name, so nothing would ever heal it; its next pull cleans the stored name.

Clicking a team opens everything logged for it, and is also where a name is
corrected. **Renaming onto a name that already exists merges the two** — which is
how a game logged against "TBD", or a club typed two ways, reaches the team it
belongs to.

Where several clubs hold the name, as "Tigers" does across a country, the one
folded into is the one the renamed team shares a page with (`namesakeToFoldInto`),
a pulled club before a stand-in; it was the first of the name in the roster,
whichever that was, and a 10U Ohio game went to a 12U Texas club. The question
that asks before a merge names the club's state.

**Where the name does not say which club, the panel asks.** Two clubs called
Tigers on the very page the renamed team played on, in Ohio and in Kentucky, is
what the page rule cannot settle: it took the one sharing more pages, a pulled
club before a stand-in, else whichever the roster held first, and the question
before the merge named that one alone, so a choice was made with nothing to say
there had been one. Pressing Merge now lists them under the name box, **Which
Tigers?**, each with what tells it from the other (where it is from, the pages it
plays on, how many games it has, and whether it was pulled from GameChanger or is
known by the name alone), none picked, and nothing is merged until one is. The
clubs listed are the name's holders that share a page with the team where two or
more do, and every holder where none does, which was the other guess: the
roster's first, on whatever page. One holder alone sharing a page is still taken
without the list, and still named in the question (`renameChoices`). The cloud's
board asks the same way: the server answers a rename with the clubs to pick from
(`rename.preview`), and now names the club by the page rule too, where it named
the roster's first of the name.

The team that already held the name is the one that stays. Where that is a stand-in
and the one renamed is a pulled club, the club's GameChanger id and schedule go to
it, and with them it stops being a stand-in: the marks of a team known only by a
name come off whichever of the two stays once it has an id of its own
(`mergeScoutTeams`). They used to stay, so a pulled club renamed to the name some
other schedule already called it left every board, still in the fit, until its id
was next pulled. A pool saved in that state is put right as it is read
(`markPlaceholders`): a club with an id is a club.

**What a club's panel says first.** Since 1 November 2026 the sheet leads with the club as
the board on screen places it: its place on the page's board and among its state's clubs there,
and its rating ("#17 of 190 nationally · #7 of 47 in KY · rating +2.5", read as the My Team
card reads its own, `myTeamGlance`), with no place for a club the board does not list; then its
record and form; then its games, those still to come soonest first with their starts, then its
results newest first, each day in words. The tools that change its data (its name, its
GameChanger links with Unlink, its age, Same team as and its state) are folded under **Fix this
club's data**, closed as the sheet opens: a button, so the keyboard reaches it and a screen
reader hears whether it is open, and whatever is typed in it stays while it is folded. The sheet
opened on those tools, a phone screen of them above the games (at 390 px the games began 917 px
down a 3,858 px sheet, the farthest-off first), with no place or rating at all, so the #1
club's sheet did not say #1 and a stray tap landed among tools that rename, unlink or fold a
club. Close and Watch are 44 px buttons where they were 33 by 16 px links. The cloud's board
draws the same panel and reads the place off the board it hands it; where nothing on the panel
can change the club, the fold is **This club's data**. Pool health's lists and the toast after
**Not this team** say their days in words too.

## The Games tab

The Games tab lists a page's games — pulled, pasted or typed in — for today
only, and no others until asked. Today is the reader's own day, as every date on
the page is read. The list began as a week either side of the app's last update,
and on 2 October 2026 the user cut it to today's games. A squad year today is
not in has no today to show: a finished season lists its last day with games,
and one not yet begun its first, so neither opens on an empty list.

**A day with no games.** Most weekdays in season have none, and the tab opened on
"No games today": a parent looking on a Friday night for Saturday's games had to
go to Show all. Since 1 November 2026 a day in season with no games opens on the
next day that has them, and says so ("No games today (Sun, Nov 1). The next games
are on Sat, Nov 7."), with **Last game day** a step back to the last day that had
them and **Next game day** forward again; with none still to come it opens on the
last. A day with games is listed alone, as the user ruled on 2 October, and a
season finished or not begun opens as above.

Nothing is out of reach. A line under the heading says how many games the day
leaves out, how many of those have no date and how many were due earlier and
still have no score, and **Show all** lists every one: the games still to play
first, soonest first by day and start, then the rest newest first, the undated
last (`everyGameListed`); a day's own list is in the same order, so a day ahead
reads its first start first. Newest first throughout, the farthest-off game led the
list, and on a seeded page of 2,693 games the next day's first game came 497th.
An old game is still scored from here. A score is two whole numbers of runs (`typedScores`); a Save
pressed with a box left empty says so, where until October 2026 it recorded 0–0. A game just added stays on the list whatever its date, so it
does not vanish the moment it goes in. On the pool of 29 September 2026 the 12U
page of 2027 held 45,107 games: 326 of them were that day's, against 11,348
within a week either side, and 2,465 dated earlier had no score yet. The list
still draws them a hundred at a time (`gamesWindow.ts`, `GamesSection`).

**One club's games.** A box above the list finds a club on the page by name and lists every
game it has there, whatever the day, newest first; **Every club** goes back to the day's list.
A club's season was otherwise a scroll through a whole page's games, every one of them listed.
Kept per page, as everything else the list shows is.

**What if?** Beside any game whose two clubs both have a row on the board on screen, on the
Games tab and in a club's panel, on the live board and this device's copy alike. It opens a
line under the game: the two clubs met today, on the ratings the board shows, worked out on the
device (`previewMatchup`) and said as Compare with says it (`forecastWords`), with the same
warning where nothing joins the two. On a played game it is what the board makes of the two
now, not what anyone expected then. Nothing is fetched for it (`WhatIf`).

## Importing

Paste games or pick a `.csv`. It is read on the device: no API key, no network
call, nothing to run out. Two layouts are recognised:

```
Date,Home Team,Home Team Score,Away Team,Away Team Score
August 22 2026,NV Stars Scout,12,Ambush,2
September 5 2026,Ambush,,NV Stars Scout,
```

```
Date,Opponent,Us,Them
2026-08-22,Velocirabbits,6,5
```

The first names both teams and needs nothing else. The second is one team's
schedule, so every score is from that team's side and the importer asks who that
is. Blank scores mean _not played yet_ in either layout.

Also read: spreadsheet (tab) pastes, headerless CSVs, `Home`/`Visitor` column
variants, a single combined `6-5` or `W 6-5` score column, quoted names
containing commas, a `Team` column crediting each row to that team, and schedule
lines like `SAT 22 vs. Velocirabbits W 6-5` under an `August 2026` heading.

**What is beside the opponent is never part of its name** (`scheduleText.ts`). A
site prints more on a line than who played and how it went, and each of these
used to stay on the opponent and so make a new team of it, with nothing in the
skipped list to say so: a status in brackets or with its innings (`W 6-5 (F/8)`,
`Final/6`, `(8 inn)`); which game of a doubleheader it is (`(DH)`, `Game 2`); a
start written without its minutes, with a time zone, or as `Noon` or `TBD`
(`SUN 23 6pm @ Ambush` was a team called "6pm @ Ambush"); a field after the
opponent; `Tie` after a level result. In a table with no header a start time, a
weekday or a field between the date and the opponent is passed over, where
`8/22/2026,6:00 PM,Velocirabbits,W 6-5` had been a game against "6:00 PM"; a
day written with its weekday in the first cell (`Sat 8/22`) is the day, an empty
first cell or a weekday alone stands where the day would be, and a first cell
with its marker on it (`vs. Storm`) is the opponent. A result cell is read with
its status on it (`L 3-10 F/6` came in with no score), a header printed again
partway down is no game (only the same header, cell for cell, since a row of
data can hold two of a header's words), and a day written with commas (`Sat, Aug
22, 2026 vs. …`) is kept whole on a line. Under a header its commas are the
day's own only as far as the header's columns allow: `Sat, Aug 22, Storm, W 6-5`
under `Day, Date, Opponent, Result` is four cells, and a `Date` column is the
date whatever `Day` column stands before it. A line naming both sides, `Comets
vs Rockets 6-5` or `Comets @ Rockets`, is the two of them, the score in the
order written.

What only looks like an aside stays on the name, since taking it off renames a
team as surely as leaving an aside on makes one. A zone's two letters after the
start are a state's as well, so they come off before the game's marker (`6:00 PM
CT vs. Bulldogs`) and stay where a bare name follows (`6:00 PM CT Bulldogs`);
three letters (`EDT`) or brackets are always the zone. A game's number at the
front comes off before a marker or where it is set off (`Game 2: Storm`), and
stays on a bare name ("Game 7 Baseball"). An age division ("Babe Ruth 13-15
Blue", "Smithtown 10-12 All Stars", two ages up to three years apart, or any two
from 13 to 19), a season ("Storm 2025-26") and a record in brackets ("Storm
(10-2)") are part of a name and no score left in it. And "at" between two names
is not read as naming both sides: `Storm at Riverside Park` on a team's own
schedule is one opponent with a place after it.

What cannot be read without a guess is listed as skipped instead: a result that
says two things (`T 5-3`, `6-5 Tie`), a result letter on a line naming both
sides, a whole score left inside a name, a line with a day and a result and no
opponent, and what only ends like a score (`Record: 5-3`, `Overall 12-4`). A
name that only looks like an aside is left alone: "Diamond Sox", "Bombers
9-10U", "Storm at Bat". A place written after a dash or an "at" cannot be told
from a name written that way and still stays on it; the review table is where
that is caught.

Everything goes through a review table before it is saved. Two things are never
guessed: a year that is not in the data (`8/22` alone gets no date rather than a
wrong one), and a line that cannot be read, which is listed back as skipped.
Rows already logged here arrive flagged and excluded, placeholders (`TBD`,
`Winner of Game 3`) are called out, and a name close to a team already known
offers it as a one-click correction.
