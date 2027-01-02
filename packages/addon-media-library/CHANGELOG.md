# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The app the viewer downloads is about a fifth smaller: its bundle no longer carries white space

## [0.1.80] - 2027-01-01

### Added

- YouTube in the Media app, hub side: search, channels and videos through your own Google API key, with the day's searches and reads counted; followed channels with new videos and who is live; optionally each person's own subscriptions
- YouTube in the Media app: linking a Google account on a hub with a public address asks, on the result page, to confirm the Dominevo account it is linked to; each person has a share of the day's searches and reads; the key check says when the YouTube API is not enabled in the Google project
- YouTube in the Media app: a sign-in links only for who may still use it, one code sign-in at a time; saves respect hidden albums and are bounded per person
- Films, subtitles, previews and images are served only to a person who may use Media; a film being sent ends when that right is taken away

## [0.1.79] - 2027-01-01

### Added

- Media: a film can be watched at 720p, 480p or 360p, and taken offline as a 720p or a light 480p copy; the hub makes the smaller picture in software, HDR mapped to SDR, never larger than the film. New setting: smaller pictures at the same time (default 2).
- Media player on a phone: the series, the episode and its details are named under the picture; audio and subtitles, the queue (seasons and episodes, or the films of a collection) and the next episode are buttons under the bar; speed, sleep timer and lock are behind the three dots; holding the left or right of the picture winds through the film

## [0.1.77] - 2027-01-01

### Added

- Media: a film or an episode can be prepared on the hub to be taken offline on a phone (original quality), with its subtitles, cover and details

### Changed

- Media and its converter are one addon package now: installed, updated and removed together, in one process. A hub that had Media Conversion installed keeps its settings; the old package is removed by itself after the update.
- Media Conversion that cannot start (for example its ffmpeg cannot be fetched) no longer stops the Media library: it says why in the log and tries again at the next film

## [0.1.76] - 2027-01-01

### Changed

- On the newest app, the Media settings keep their tabs and the Save / Discard bar in place, and an administrator can look at a source's stored key.
- An administrator can pick the cover of a season (series menu, Change cover); the choice is for the whole home
- Announced seasons: a followed series shows a season that has no date yet, with its own card, and two notifications say once when it is announced and when it gets a date

## [0.1.75] - 2027-01-01

### Changed

- Media settings: the Library and Services tabs are now rows that open a page each, with the sources of the details ordered by dragging and the import of followed series and movies run separately.
- Media settings: true state for online subtitles, errors with retry, a question before unsaved sources are lost, and saves that no longer overwrite newer changes

## [0.1.74] - 2027-01-01

### Changed

- An administrator can point a film or a series to another folder that already has its files; watched marks, lists and the chosen match stay.
- An administrator can move a film or a series to another library folder, also on another disk: originals are removed only after every file is copied and checked.
- Media: an administrator can move a series or a film to another library folder, or point it at a folder that already has the files, with a preview first, progress while it runs, and a notification on their phone when it ends
- Series page: no more empty space between the buttons and the video details on a phone
- Audio and subtitle tracks are named in the app's language on the phone too, a downloaded subtitle says where it comes from, and files with several tracks in one language get their track names first

## [0.1.73] - 2027-01-01

### Changed

- Subtitles look the same on iPhone, Android and web: five ready looks (size, colour, height, outline, background), on a new Subtitle look page and in the player's subtitle sheet, saved per person on the hub. The old Small / Medium / Large size is replaced.

## [0.1.72] - 2027-01-01

### Changed

- Online subtitles need no API key any more: search works out of the box and downloads work without an account, 5 a day; your own free account raises them to 20.
- The online subtitle search has a language picker, starting with your own language, and shows the credit to OpenSubtitles.com.
- A refused subtitle account is said as such and no longer blocks downloads; it is not tried again until the username or password change.
- Media app: sliding a finger on the letter index now shows each letter large and moves the list to it
- Online subtitles need no API key any more: search works out of the box and downloads work without an account, 5 a day; your own free account raises them to 20.
- The online subtitle search has a language picker, starting with your own language, and shows the credit to OpenSubtitles.com.
- A refused subtitle account is said as such and no longer blocks downloads; it is not tried again until the username or password change.
- Media app: sliding a finger on the letter index now shows each letter large and moves the list to it
- Audio and subtitle tracks of the same language are now told apart by their own title, Chinese script, flags or format

## [0.1.71] - 2027-01-01

### Changed

- The Media search finds a title without typing the hyphens and other signs between its words
- The information sheet of an episode, a film or a series leaves the page in sight above it, however long the description
- Opening the settings from the player pauses the episode, and the online subtitles button goes straight to their account
- Administrators can see the files of a film or a series, move them to a bin with a set number of days, restore them or empty it, and read who did what.
- Media app: an administrator can see a title's files, move them to a bin with a preview, restore them, empty the bin and read the history.

## [0.1.70] - 2026-12-31

### Changed

- Media app: a film or episode the phone cannot open because of its file format or sound now plays anyway, converted by the home server while you watch (needs the media converter addon).
- A film played as the hub's stream now has its subtitles (in the file and beside it), chosen as for direct play

## [0.1.69] - 2026-12-31

### Changed

- Media app: marking an episode watched no longer reloads the series page; the page has one menu beside its buttons; holding an episode (or its menu button) opens a sheet with its whole description and file details. The two season buttons under the season are gone (the menu has them), Play moves on to the next season when one is finished, and an open list filtered or sorted by watched follows the mark.
- Media: the series and film information sheet is now the same as the episode detail, and detail and cast sheets are only as tall as their content, clear of the status bar

## [0.1.68] - 2026-12-31

### Added

- The match of a film or a series shows the name of its file or folder.

## [0.1.67] - 2026-12-31

### Added

- An administrator can now correct a film or a series that was matched to the wrong title: the chosen title survives a rescan and every change is audited.
- A title chosen by hand is dropped when its source comes to name another title, and a later folder identify replaces it.

## [0.1.66] - 2026-12-31

### Changed

- The player: the volume swipe is at the right edge only; a sideways swipe at the top centre sets the screen brightness (needs a newer app); headphones taken off pause the video (on Android now, on iPhone with the next app version); wired or bluetooth ones put back within ten minutes start it again (needs a newer app).

## [0.1.65] - 2026-12-29

### Changed

- Release notifications say a near day in words, with the date in brackets: "Season 2 comes tomorrow (Wed, Dec 30)"

## [0.1.64] - 2026-12-28

### Changed

- The app can be offered in a stable and a beta build, and says which parts of the phone app it needs.

## [0.1.63] - 2026-12-28

### Changed

- The search of a list in the Media app is built against the shared declaration of the app's own search; nothing changes on screen.

## [0.1.62] - 2026-12-27

### Changed

- Movie collections: following one follows every movie of it that is not in the library, and movies announced later are followed by themselves.
- Movie collections in the app: the page of a movie shows the others of its collection, and a collection has its own page, its row in the Catalogue and its place in the search.
- A new movie announced in a collection you follow is told by "New season or new date", one line per collection.
- A movie of a followed collection that you stop following stays stopped in every collection that has it, until you follow it again.

## [0.1.61] - 2026-12-27

### Changed

- The six Media notifications about releases, what was left to watch, what is missing and library problems are switched on once for every administrator, on their own phones with the app. What somebody already chose or switched off stays as it is, and one deleted from this version on does not come back; one deleted before cannot be told from one never set, and is switched on once
- A followed movie is out from its digital or disc release, first in the country of the "Where to watch" region (without one, that of the server language), else in any. While it is only in cinemas it is neither wanted nor missing
- The calendar and the release notifications also show the day a movie is in cinemas, named as such
- A movie whose home release is learned only after it has passed is told too: it counts as out from the day it was learned, in the news and in what is still missing

## [0.1.60] - 2026-12-27

### Added

- Two notifications for administrators, each switched on by the person: "Out but still missing", what came out 1, 3 or 7 days ago among the followed titles and has no file yet, or which folder or source keeps that from being checked, and "Library problems", a source that does not answer, a folder that cannot be read or a disk nearly full

### Changed

- The notifications about new films and episodes, releases, release news and what was left to watch can be kept in front for 1, 2 or 5 minutes.
- The notifications of Media have shorter names and a few words each in the lists; the full explanation is in the form
- Media settings have a Notifications tab for everybody: each person switches on what Media tells them and picks the hour and the phones in one place. In Italian the first tab is now called "Tu" (needs a recent version of the app)

## [0.1.59] - 2026-12-27

### Added

- Two new notifications each person can switch on for themselves: "Tomorrow's releases", the evening before, and "Releases of the week". Each is one message, at the time and on the phones the person chooses
- Two more notifications each person can switch on: "Release news", at most once a day, when a new season is announced or a release date appears or changes, and "Left to watch", once a week, up to five titles left unwatched for 7, 14 or 30 days

### Fixed

- The releases calendar shows every episode on its own day also in the weeks when the clocks change

## [0.1.58] - 2026-12-26

### Changed

- A film refused because the converter is full says which limit was met, in numbers. Ships together with the server and Media Conversion

## [0.1.57] - 2026-12-26

### Changed

- Internal: the tests now check the library's calls against the hub's own rules for stored data; nothing changes in use

## [0.1.56] - 2026-12-26

### Fixed

- Followed and searched titles are matched to the items of the library in batches, instead of one database lookup per title

## [0.1.55] - 2026-12-26

### Changed

- The notification of a title that is ready no longer shows its plot or its episodes twice when it is opened
- The notification of a title that is ready keeps its text when a long title, plot or episode name does not fit the drawing
- A film can be opened as a stream when the player cannot take the file as it is (needs Media Conversion; the app uses it from the next app update)
- A playback link and a film being converted stop working within seconds when its person loses the right to use Media, not only when the account is disabled
- An administrator's playback links keep working while the rights of the other people cannot be read, for example just after the hub started

## [0.1.54] - 2026-12-25

### Changed

- Media app: for an administrator, Settings are in four tabs: You, Library, Services and People. A change that was not saved stays in its tab
- Media app: the Catalogue has two tabs, Titles and Calendar. Each followed title says how much is missing and which episode comes next, and "With missing" shows only the titles that lack something
- Media app: while a film's page loads, its facts and its story have their place already; the Play button of a series no longer waits for the season being looked at
- Media app: a followed title opens a page of its own: how many episodes are in the library, missing and coming, then every season with what is missing; choosing the seasons and stop following are there
- Media app: each release in the Catalogue's calendar has its cover, and a tap opens the page of its title
- Media app: the Catalogue's search looks first among the titles you follow, then online for new ones, and the calendar has a search of its own; with a viewer that offers it, typing mistakes are forgiven
- Media sends its own "Ready to watch" notifications, with the poster and the plot or the list of new episodes: an administrator turns them on for everyone in the notification rules. A button on a series stops them for you
- Media app: while a film's page loads, its facts and its story have their place already; the Play button of a series no longer waits for the season being looked at
- Media app: a followed title opens a page of its own: how many episodes are in the library, missing and coming, then every season with what is missing; choosing the seasons and stop following are there
- Media app: each release in the Catalogue's calendar has its cover, and a tap opens the page of its title
- Media app: the Catalogue's search looks first among the titles you follow, then online for new ones, and the calendar has a search of its own; with a viewer that offers it, typing mistakes are forgiven
- Media app: an administrator sees in Play on the TVs found on the network and adds one from there, then it is chosen unless they picked another one. The app now shows a TV the server has not read yet as "Checking", not as unreachable, and names the add-ons whose TVs are not searched because they are switched off

## [0.1.53] - 2026-12-25

### Added

- Notifications about films and episodes respect hidden titles and age limits, the "Ready to watch" rules included.

### Changed

- Hub: the list of TVs tells apart one that was not read yet from one that is off. The app does not show it yet
- Media app: Settings are in the bottom bar, after the Catalogue, instead of a button at the top (with a viewer that has room for six; an older one keeps the button)
- Media app: in Settings an administrator sets the highest age each person may see, and whether titles without a rating are shown to them; a person with a limit reads there, and on an empty list, that titles are hidden
- Media app: the library lists have an age filter, next to genre and year
- Media app: on a phone, a filter that is on and out of view is scrolled into view; My list and the empty list of blocked titles no longer say something untrue to or about a person with an age limit
- Media: while a page loads, every part shows placeholders in its own place and in the shape of the result; before, they were drawn one over another at the top.

## [0.1.52] - 2026-12-25

### Changed

- Playing on a TV: when the TV does not go to the place you left off and starts from the beginning, your saved place is kept instead of being overwritten, and Continue here opens at that place

## [0.1.51] - 2026-12-25

### Changed

- A title hidden from a person can no longer be opened by them through a saved address: video, subtitles, scrub thumbnails and pictures answer as if it did not exist, and the next requests of a TV that already has a link are refused; a film the TV has already taken whole still plays
- Hiding a title from a person also stops a film they are already watching, within about ten seconds
- A link given to a TV stops working when the person it was made for is deleted or disabled
- The hub can hold an age limit for a person: titles above it are out of their lists, search, shelves, files and links. An administrator sets it through the API (mediaLibrary.setAgeLimit)
- The library lists can be narrowed by age rating
- A person with an age limit does not see titles without a rating, home videos and albums, unless an administrator turns that on for them (showUnrated in the same call)
- Subtitles can no longer be searched or fetched for a title hidden from the person who asks
- A title hidden from a person stays hidden when its stored row is damaged
- Media app: after a video that did not resume, a place you choose is kept as your position even when the video lands a little off it
- Media app: a new Catalogue section, for administrators: search a series or a movie and follow it, also before its first episode is out, and see what is missing and what comes out next (needs a viewer with room for five sections)
- An administrator with an age limit no longer finds what is above it in the followed titles, in what is missing or coming out, and when searching for something to follow

## [0.1.50] - 2026-12-25

### Added

- Media home: every shelf has See all, My list shows how many titles it holds and opens whole with a mark on what is watched, and new shelves for films and comedies not watched yet and series to finish
- Film and series pages show rating, genres, file data and the audio and subtitle choice before you start; a series lists missing and upcoming episodes; on a computer the sections are a column and the home opens with what you are watching

### Changed

- Playing on a TV with none set up now says where a Chromecast is added, or to ask an administrator
- Media home: Continue watching and Recently added open the same titles as their shelf, and shelves leave out what has no file to play yet
- A series whose available episodes are all watched counts as watched, even while other episodes are missing
- Playing on a TV from the home starts where you left off, and a film nobody started can be sent to a TV
- A library scan keeps a title's poster and plot when the metadata service does not answer
- Media app: when where you left a title cannot be read, the player, the film page and Next episode on a TV ask again instead of starting over and losing your place
- Media app: a title you just watched resumes where you left it even when the home server cannot be asked again
- Media app: a title you played on a TV, left on a weak connection or marked with its whole series no longer starts again from an old position
- Media app: the seek bar of the player and of the TV remote follows the finger without moving the page, a video that does not start says it is loading and offers Retry from the same point after 30 seconds, and a film brought back from a TV opens in a new player where the TV was
- Media app: a film that loads but does not start no longer loses its saved position, Retry goes back to where it was to start, and the TV remote's bar keeps the place you chose until the TV gets there
- Media app: a video that cannot resume where you left it now plays from the start, says so and keeps your place instead of stopping after 30 seconds; a video that takes too long also offers From the beginning; a place chosen while paused is kept when you close

## [0.1.49] - 2026-12-24

### Changed

- Media app: the series, movies and videos lists filter by state, genre and decade with counts, sort four ways and load while you scroll; search also finds people and single episodes, in groups, and a person opens their titles
- Media lists: a filter group keeps every value the section holds, titles that start with a digit or a non-Latin letter have their own entries in the letter rail, very long titles page correctly
- Media lists go back to the top after a new order, filter or letter, and a chip takes a letter back; search shows the first 12 per group with Show all

## [0.1.48] - 2026-12-24

### Changed

- Media follows you between devices: playback preferences and the language chosen in a series are kept per person on the hub, a title can be removed from Continue watching, and a title page shows where you paused it with Continue here
- Media settings always work: while the hub has not answered they show this device's values and say so, with a retry when the read failed; a title page says Playing on another device while it is still playing there; a card's menu also opens with the right click, the menu key and a screen reader
- Media app: "Playing on" on a title page ends when the other device pauses or closes, is re-read while the page is open, and is dropped when the hub stops answering; a refused setting no longer stays on the device, and a long press on touch web opens one menu

## [0.1.47] - 2026-12-24

### Changed

- Media app: play a movie or an episode on a TV from its page or the player, with a remote, a "Playing on" bar and "Continue here"; the player says why a file cannot play, and gains From the beginning, an intro skip setting, a sleep timer, Skip credits, 1.75x and, on a computer, keyboard keys, volume and full screen
- Media app: a file is tried before it is called unplayable, with Try anyway; Play on and Continue here start from the real position, show only your own TV sessions, and touch browsers keep the touch player; the sleep timer survives the next episode
- Media app: on a phone the series page's jump button stays above the "Playing on" bar, and the bar's Italian line no longer cuts the TV's name
- Media app: the next episode on a TV resumes where you left it, a finished episode no longer offers Continue here, the intro skip setting is per person, a retry resumes at the last position, and the series page on a computer has the same buttons as a movie

## [0.1.46] - 2026-12-23

### Changed

- Internal: the app's theme sizes match the viewer's full type scale; nothing changes on screen.

## [0.1.45] - 2026-12-17

### Changed

- The Settings screen scrolls in the kit screen scroller (host API 13) so its last rows are never hidden behind the bottom nav; it needs a viewer with host API 13
- The hub can cast a library item to a receiver and keeps the starting user's watch progress

## [0.1.44] - 2026-12-15

### Changed

- The media library keeps a 90-day audit record of what it did (scans and rescans, imports, matches and pins, follows, subtitles, prunes; refused and skipped actions included) and offers it to the hub's audit view

## [0.1.43] - 2026-12-14

### Changed

- Media app pages scroll under the shell's bottom bar instead of being cut above it (needs a viewer with the bottom-inset hook; older viewers keep the previous padding)

## [0.1.42] - 2026-12-14

### Changed

- Ready notifications are filed under the Media category

## [0.1.41] - 2026-12-12

### Changed

- The media app uses the viewer's own section bar

## [0.1.40] - 2026-12-12

### Changed

- A notification rule can now fire when a followed series or movie is ready to watch (media-library/ready): new episodes of one series are grouped into one message after a quiet window (Group new episodes for, default 10 minutes).

## [0.1.39] - 2026-12-12

### Fixed

- A movie pin on a folder is refused (pin the movie file) and an ignored folder pin is logged.

## [0.1.38] - 2026-12-12

### Added

- The media library can search TMDB series by title (searchSeries), marking the ones already followed.

### Changed

- An admin's manual match now wins over a stale Plex pin on the same item

## [0.1.37] - 2026-12-12

### Changed

- A movie pinned with only a TVDB id now still gets its TMDB match by title search instead of staying unmatched.

## [0.1.36] - 2026-12-12

### Changed

- A movie or series folder named with separators the catalog spells differently (for example '+', '/' or ':') is now matched to its catalog entry, and takes the catalog title on the next scan
- Media library: movieDestination and lookupMovies let another addon pick the folder of a followed movie and search TMDB movies

## [0.1.35] - 2026-12-11

### Added

- The followed list carries each linked item's poster, so another app can show covers

### Changed

- New app icon in the shell, drawn for this app in the shared Dominevo style

### Fixed

- Titles from file names that use '+' between words are cleaned and matched

## [0.1.34] - 2026-12-11

### Changed

- Fix: a Radarr movie in a collection folder no longer renames every movie in it; movie pins are keyed on the file

## [0.1.33] - 2026-12-11

### Changed

- Covers: arr posters keep serving while a source is switched off, series folders with language tags, season folders and episode-style names now match, and the follow import pins each arr folder to its TMDB/TVDB id

## [0.1.32] - 2026-12-11

### Added

- media library: a cross-origin web viewer (desktop app, hosted viewer) can now play a video and its subtitles from a signed, expiring link

### Changed

- A system backup no longer carries the trickplay sprites and the image cache; both are rebuilt on demand.
- Sonarr and Radarr each get a source switch separate from the connection: turn the source off and keep the URL and key for the follow import.
- Recently added lists only what can be played: a movie without a file, or a series with no playable episode, no longer ranks first.
- Follow movies as well as series: a followed movie is wanted once it is released (its digital or physical date, else the theatrical one) and the library holds no file; lists, wanted and the calendar include movies.
- Import follows from Sonarr/Radarr: preview or run, in the background, follows every monitored series (all seasons, or from the first monitored one) and movie by TMDB id; titles already followed are left as they are.
- Followed series now link to their library item: series titles ignore language tags in file names (the show folder wins when it carries a year), TMDB is asked again with the ids later providers found, four-digit episode numbers are read, and episodes numbered per season or split across seasons count as on disk. A series whose title loses a language tag or takes its folder title gets a new library id, so its watchlist, pin and hidden-from-user entries must be set again.
- The five folder settings (folders to walk, video folders, the three hub paths) now open a folder browser; stored values are unchanged.
- Declares the viewer plugin host API from the shared @dominevo/viewer-kit types instead of its own ambient copy (no change to the app)

## [0.1.31] - 2026-12-08

### Changed

- Videos: the same channel saved in several video folders is now one album, titled as the first folder listed spells it; existing albums keep their watch history.

## [0.1.30] - 2026-12-08

### Changed

- Cast names show in Latin script when TMDB has one, and an age rating falls back to the US one when your region has none
- Cast names written in another script show their Latin form when TMDB knows one (existing titles update on their next metadata refresh)

## [0.1.29] - 2026-12-07

### Changed

- Added a read-only lookupSeries method that resolves a TVDB id to its TMDB series and says whether it is followed, without following it.

## [0.1.28] - 2026-12-07

### Added

- The media library keeps the household's followed series with a daily catalog of aired episodes from TMDB, and answers which episodes are missing, what airs next, where a season belongs on disk, and can nudge a rescan

### Changed

- The media library numbers each wanted episode across seasons, lists a followed series' whole catalog (followEpisodes), and follows a series by TVDB id

## [0.1.27] - 2026-12-07

### Changed

- Media home 'Recently added' now shows the last 20 additions: new titles and series that received new episodes, each labelled (New / New episodes); a series with new episodes opens on the season of its first new episode
- Scrub thumbnails and intro/credits markers of items already in the library now run only in a night window (default 01:00-07:00, optional pause window) and never while someone is playing; new items are analysed right away
- A Videos section: folders listed under Video folders become albums (first-level folders) and loose videos, with no online lookup
- Media app: a Videos section beside Series and Movies, an album page listing its videos newest first, and NEW VIDEOS on albums in Recently added
- Videos and albums play: their files, posters, subtitles and trickplay are no longer refused as unknown ids
- Media library: an on-demand Import from Sonarr/Radarr (Settings, Import from Sonarr/Radarr) links each Sonarr/Radarr item to the folder item with the same file and carries over watch state, watchlist, blocks, pins and markers; run it after clearing the Sonarr/Radarr source and rescanning
- Tapping a NEW EPISODES card opens the series on the first new episode.

## [0.1.26] - 2026-12-06

### Changed

- Series seasons get their own poster (a season01-poster sidecar, else TMDB), and Continue shows the next episode after one is finished.
- Series screen: seasons are a row of posters, episodes scroll smoothly, a jump button and a season change land on the first unwatched episode, and Continue labels the next episode "Up next"

## [0.1.25] - 2026-12-06

### Changed

- Player: a Skip intro button during the intro, and the next-episode card at the credits marker when the item has one

## [0.1.24] - 2026-12-06

### Changed

- Episodes get skip-intro and credits markers, found in the background from the audio a season shares (setting: Skip intro and credits)
- Episode credits are also found from the picture (rolling text on a dark screen) when the audio finds none; a season whose files cannot be read is retried instead of stored empty
- A video-credits read that fails on one episode no longer discards the season's intro markers: that episode is tried again alone

## [0.1.23] - 2026-12-06

### Changed

- An admin can block a single series or movie for chosen users; it disappears from every list for them.

## [0.1.22] - 2026-12-05

### Changed

- Online subtitles: search OpenSubtitles from the player and keep a chosen one as a track, with the daily download quota (settings: API key, username, password).
- The player's subtitle sheet has a Search online row: pick a result by language, release and downloads, see the day's remaining downloads, and get a clear message with an action for every refusal

## [0.1.21] - 2026-12-05

### Changed

- Media app: administrators get the library settings (Plex, TMDB, folders) in the app's settings, rendered from the addon's own settings schema

## [0.1.20] - 2026-12-05

### Changed

- The Media app sits second in the viewer's apps drawer, after Viewer and before Admin.

## [0.1.19] - 2026-12-05

### Changed

- Search shows titles missing from the library, with Open in buttons for the streaming services you subscribe to (Netflix, Amazon Prime Video and Disney Plus open their own search, others share a Where to watch button); new Where to watch settings: region and services, needs the TMDB token

## [0.1.18] - 2026-12-04

### Changed

- The Media player shows chapters (ticks on the seek bar, the chapter name while scrubbing, a jump list), lets you pick external subtitle files and shift their delay in 0.1 s steps, and shows a thumbnail above the seek bar while scrubbing.

## [0.1.17] - 2026-12-04

### Changed

- Media opens on phones again: the app bundle no longer contains code the phone runtime cannot load

## [0.1.16] - 2026-12-04

### Changed

- Media opens as the addon's own app inside the Viewer (needs Viewer 0.1.44)
- The Media app now ships from the addon as a native plugin (full browse, details and player)

## [0.1.15] - 2026-12-04

### Changed

- The media plugin app is now offered to viewers as well as admins by default

## [0.1.14] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.13] - 2026-12-03

### Changed

- A malformed person in a TMDB answer is skipped instead of failing the whole season and pausing TMDB for the scan.

## [0.1.12] - 2026-12-03

### Changed

- The Media (plugin) app now lists your movies instead of always showing 'Nothing to watch yet', and shows an error when the library cannot be loaded
- Media plugin app: the host strip now carries the title and Back (no own header); Back closes the player first, and older viewers without the Back hook still run it
- Media plugin app: keeps its own back header on viewers older than 0.1.37 and shows the movie title in the player

## [0.1.11] - 2026-12-03

### Changed

- Scrub thumbnails: the Media addon generates trickplay sprite sheets and a WebVTT index in the background, one ffmpeg at a time at low priority (setting Scrub thumbnails, on by default)
- Media (plugin) starts on iPhone: the bundle no longer relies on block scoping the phone does not apply

## [0.1.10] - 2026-12-03

### Changed

- Adds an admin-only 'Media (plugin)' app, a React Native plugin spike the viewer loads from the addon.

## [0.1.9] - 2026-12-03

### Changed

- The age rating is read for the likely country of the server language for every language, not only eleven
- Media library: reads each file's chapters, finds .srt/.ass/.ssa/.vtt subtitles next to the video and serves them as WebVTT with an optional delay

## [0.1.8] - 2026-12-03

### Changed

- Watchlist per user, and genres, runtime, rating, crew and cast with photos for every title and episode
- TMDB requests are paced (20 a second) and honour Retry-After; the watchlist total counts only items still in the library

## [0.1.7] - 2026-12-03

### Changed

- Library titles and overviews follow any default language chosen in System settings (Chinese uses the simplified catalogue)
- Series, movie and search lists are now sorted A-Z by the title shown in your language, not the stored title.
- Episode and cover images served over plain http by your Sonarr or Radarr now load; only URLs on the configured arr address are fetched, every other http URL stays refused.

## [0.1.6] - 2026-12-03

### Changed

- Library titles and descriptions are shown in each viewer's language (from TMDB translations), falling back to the server default language, then to the stored text

## [0.1.5] - 2026-12-03

### Changed

- Import watched state, resume positions and Plex's TMDB/TVDB/IMDb ids from a Plex server (preview, then import; re-runnable, nothing stays linked), with the ids kept as pins that survive rescans
- Large libraries (over 2,000 items) are read whole: the Plex import matches every movie, and a rescan no longer re-probes files or re-asks TVmaze past the first 2,000
- Media Library can look up movies and series on TMDB with your own access token (Settings, Metadata); a short guide explains how to get one
- The media library can also look titles up on TheTVDB, OMDb and AniList, and fetch posters and backgrounds from Fanart.tv, with your own keys; TMDB is now asked before TVmaze
- Media library: the metadata providers are one reorderable list (switch each on, paste its key in the row, move it up or down), with a guide to get each key; your existing order, switches and keys are carried over

## [0.1.4] - 2026-12-03

### Changed

- Every episode and every movie without a cover now has a still: Sonarr's own screenshot when it has one, otherwise a frame cut from the file.
- The media library now works with no Sonarr or Radarr: series, seasons and movies are grouped from your folders, NFO files and posters next to the media are read, and TVmaze fills in what is still missing (order and on/off per step in the settings). A local NFO now overrides the text Sonarr or Radarr gave, series titles are sent to TVmaze to fill fields that are still empty, and a folder show whose files carry no show name in them (`Season 01/S01E01.mkv`) is now named after its show folder, so its series id changes (episode and movie ids and watch progress are untouched).
- Episode lists now include each episode's overview
- The media and action routes the viewer app uses are declared viewer, so non-admin viewer accounts keep live view, clips and notifications.

## [0.1.3] - 2026-12-02

### Changed

- The Media app has its own icon: the Dominevo drop with a play button in the centre.

## [0.1.2] - 2026-12-02

### Changed

- The media library declares a Media playback address role, so the operator can choose which hub address the apps stream library media from.

## [0.1.1] - 2026-12-02

### Added

- New addon: a series and movies catalogue from the arr apps and plain folders, with per-user progress and direct play
