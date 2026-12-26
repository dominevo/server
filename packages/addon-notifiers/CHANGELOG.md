# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.17] - 2026-12-26

### Changed

- Zentik takes texts up to 4000 characters instead of 500; a longer one ends with an ellipsis

## [0.1.16] - 2026-12-26

### Fixed

- Each notifier type says whether a person may add it themselves; types with a free address are for administrators

## [0.1.15] - 2026-12-26

### Changed

- A list sent without a text of its own arrives as a table by email, with bold section titles on Telegram, Discord and WhatsApp, and as plain text on Pushover, ntfy, Gotify and Zentik; one too long says its failed and urgent rows first and ends with the number of rows left out. A webhook also gets the list as data

### Fixed

- A text longer than 500 characters reaches Zentik cut at 500: the service refused the whole message before
- A notification with an uploaded picture reaches ntfy when its text has line breaks or letters outside ASCII

## [0.1.14] - 2026-12-26

### Changed

- An alarm notification sent where no unlocked phone can be asked for offers a mode change only while the alarm is disarmed; Disarm stays (#1550)

## [0.1.13] - 2026-12-25

### Changed

- A notification sent outside the app no longer carries the name of the sensor an alarm button leaves out

## [0.1.12] - 2026-12-25

### Changed

- Discord shows every picture of a notification, in order; a second picture sent as a link was lost before.

## [0.1.11] - 2026-12-21

### Changed

- A notifier reads a hub artifact by id: bytes through the hub store, a minted link for a url target
- A url-mode notifier whose hub has no public address now drops the attachment and still sends the text

## [0.1.10] - 2026-12-14

### Changed

- A notification delivery that times out now says how long it waited ('timed out after 10000 ms') instead of 'This operation was aborted', and its log line names the camera and the target.
- An attachment fetch that times out now says which attachment it waited for, from which host, and for how long, tagged with the device; the notification is reported as not sent.

## [0.1.9] - 2026-12-14

### Changed

- A webhook target without an endpoint URL is now reported incomplete (the URL field is required)
- Every notifier kind drops a live attachment silently (debug log) and never fetches it

## [0.1.8] - 2026-12-07

### Changed

- Zentik confirm buttons (open door, open garage) always ask for Face ID or the passcode and run in the background; the per-target switch is gone

## [0.1.7] - 2026-12-05

### Changed

- Zentik confirm buttons now ask for the phone unlock (Face ID / passcode) and run in the background instead of opening a confirm page
- Zentik: new per-target switch to ask for the phone unlock on confirm buttons (off by default; needs a Zentik app that supports it)

## [0.1.6] - 2026-12-05

### Changed

- A notification target created with no session is owned by the break-glass admin, so it can be shared and reached by user rules
- Internal: the target builder is the single owner-stamping one.

## [0.1.5] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.4] - 2026-12-03

### Changed

- The media and action routes the viewer app uses are declared viewer, so non-admin viewer accounts keep live view, clips and notifications.

## [0.1.3] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.2] - 2026-11-30

### Changed

- The settings schemas carry catalog keys, so the forms show in Italian

## [0.1.1] - 2026-11-28

### Changed

- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-notifiers, restarting at version 0.1.0.

## [1.2.643] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.642] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.641] - 2026-11-19

### Changed

- Pushover and Zentik targets can set their alert sound per notification rule

## [1.2.640] - 2026-11-19

### Changed

- Rebuilt against updated dependencies.

## [1.2.639] - 2026-11-13

### Added

- Email notifications include up to three images: inline in HTML, attached in text.

## [1.2.638] - 2026-11-13

### Changed

- Email targets pick the Google account or SMTP relay that sends them under Send with; existing targets are linked automatically, and every target kind can send a test from the editor before it is saved.
- Email targets written before Send with move to the sender the old path really used (the account matching From, else the first signed-in one, never a signed-out one); the move retries on the next start when the mail provider is not up yet, and an unmoved target can still be switched or renamed

## [1.2.637] - 2026-11-11

### Changed

- The old per-user notification target calls are gone; the viewer manages its targets as integration instances.

## [1.2.636] - 2026-11-10

### Changed

- Telegram messages can be posted into a forum topic: a rule sets the topic per target.

## [1.2.635] - 2026-11-09

### Changed

- Removed the unused legacy settings-store port adapters
- Notification targets are listed, edited, switched, tested and deleted through the instance door
- A notification target the migration could not move stays served from the retired kind, and the migration runs again on the next boot until it has moved
- The Notification Center keeps working on the previous viewer release: the five my-target actions answer again, as delegates onto the same per-user instance door.
- The email target's provider picker shows a relay that has not sent yet as not checked yet, and not verified only after a failed send.

## [1.2.634] - 2026-11-08

### Changed

- No operator change: the legacy target rows the migration is tested against now live in a replay seed

## [1.2.633] - 2026-11-07

### Changed

- Notification targets are served only as integration instances; the viewer's nc.* target actions keep working with the same secret protection

## [1.2.632] - 2026-11-06

### Changed

- Translations that were silently ignored because the catalog nested its keys are now loaded.

## [1.2.631] - 2026-11-06

### Changed

- Notification targets are instances of the notification function: Telegram, Home Assistant, Alexa and the rest keep their ids, switches and secrets, and rules naming them keep dispatching

## [1.2.630] - 2026-11-06

### Changed

- The email target's relay picker words its empty choice "Default relay" again

## [1.2.629] - 2026-11-06

### Changed

- The email target's relay pin is an instance picker over the email providers' relays

## [1.2.628] - 2026-11-02

### Changed

- An email target's relay is now a picker of the chosen provider's relays by name, with 'Default relay' as the empty choice; a relay that no longer exists shows as 'missing relay <id>'.

## [1.2.627] - 2026-11-02

### Changed

- An email target can be pinned to one relay of its SMTP provider; unpinned targets keep using the first configured relay

## [1.2.626] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.2.625] - 2026-10-31

### Changed

- A test notification's sample image now reaches the service as an absolute public URL

## [1.2.624] - 2026-10-30

### Changed

- Notification targets pick a broker and list their options inside the add/edit form; the page-wide Find devices dialog is gone

## [1.2.623] - 2026-10-27

### Changed

- Shown as "Notifications"; the email hint names "Google" and "Email (SMTP)".

## [1.2.622] - 2026-10-27

### Added

- Notifications: System notifiers addon for Dominevo — a `notification-output` collection provider hosting per-kind notifier adapters (ntfy, pushover, gotify, telegram, discord, webhook, zentik).
- Provides the addon Notifications.
