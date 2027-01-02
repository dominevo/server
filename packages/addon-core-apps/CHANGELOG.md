# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The app the viewer downloads is about a fifth smaller: its bundle no longer carries white space

## [0.1.9] - 2027-01-01

### Added

- Tapping the weather widget opens the weather page of the Calendar app

## [0.1.8] - 2026-12-29

### Changed

- A tap on the weather widget opens the Weather page of the Calendar, on the widget's place

### Fixed

- A weather link that is still waiting no longer moves the person away from a section they chose meanwhile, and one that is never answered is logged

## [0.1.7] - 2026-12-28

### Changed

- The app can be offered in a stable and a beta build, and says which parts of the phone app it needs.
- If the files of one app cannot be read, the other one is still offered and the log says which is missing.

## [0.1.6] - 2026-12-27

### Changed

- Calendar shows the weather: the sky beside each day, the hours of a day, and a Weather section with the places of the house and your own (needs the weather permission, and version 0.1.239 of the phone app)

## [0.1.5] - 2026-12-25

### Changed

- The Calendar notification settings are saved as one of the hub's notification rules: a change made at the same time elsewhere is no longer overwritten, and devices that cannot be read are said to be unreadable
- Calendar: a bottom bar with Calendar, Agenda, Calendars and Notifications (on a wide window the calendars stay in the side panel); the Agenda is its own page with New event, and Back returns to the Calendar before leaving the app
- Calendar: the Agenda loads the following days when you reach the end of its list, a link to a day or an event opens from any section (and says so when the event is not found); the section the app reopens on is kept apart per hub and person
- Update the Calendar app and the hub together: until both are updated, the Notifications page of the Calendar says that there are none

## [0.1.4] - 2026-12-25

### Changed

- Calendar: reminders go only to the devices you choose under Where to receive. With none chosen, or none available, nothing is sent and the Notifications page shows a warning that opens the choice
- Calendar: a chosen device that is switched off is marked in the list and counts as not receiving; a chosen device that cannot be checked right now is not called unavailable, and one an administrator chose for you is shown by its name

## [0.1.3] - 2026-12-24

### Changed

- Calendar: a Notifications page for each person - event reminders on or off, the time for all-day events, where to receive them, mute, and the reminders of each calendar they follow; the event form shows and edits the event's reminders

## [0.1.2] - 2026-12-24

### Changed

- Calendar app: a calendar that cannot be read (needs a new sign-in on the hub, or is unreachable) is now named in the list and in a line above the month, and empty days say events could not be read instead of looking empty
- Calendar: the edit form of an event can change its calendar, asking first about what the new calendar cannot keep.

### Fixed

- Calendar app: it reads and changes the hub's calendars again; it was calling them under names the hub does not know and showed "Calendar not available"

## [0.1.1] - 2026-12-23

### Changed

- New addon: the bundles and drawer entries of the core apps, Calendar and Intercom (not shown until their screens ship).
- Calendar is now a bundle served by the hub: same screens, texts and gestures, with its preferences kept on this device, per hub.
- Calendar sheets carry their dialog label; Calendar preferences merge a choice made before the hub storage is ready and never cross hubs.
- Calendar targets host API 25: its own English and Italian texts, an automatic colour that ignores the theme, Retry on a failed access read.
- Intercom is now a bundle served by the hub: same screen, texts and hold-to-talk, in English and Italian, drawn over the viewer's walkie (the engine, the permissions and the audio stay in the viewer).
