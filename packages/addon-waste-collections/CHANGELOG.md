# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.6] - 2026-12-24

### Changed

- A calendar that could not be read is reported as unread instead of empty.

## [0.1.5] - 2026-12-20

### Changed

- Waste collection calendars are listed as read-only.

## [0.1.4] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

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

- Renamed to Dominevo: the package is now published as @dominevo/addon-waste-collections, restarting at version 0.1.0.

## [0.1.46] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [0.1.45] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [0.1.44] - 2026-11-19

### Changed

- An instance's on/off switch is read from the hub registry row, and moved there from the record on first boot

## [0.1.43] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [0.1.42] - 2026-11-09

### Changed

- A boot where the migration engine is unreachable, or legacy sources have no record, logs an error
- Waste sources are served only from their records; a source still in the legacy setting stays unavailable until the migration has copied it

## [0.1.41] - 2026-11-09

### Fixed

- A waste collection calendar names its source record, so an enabled source shows once on the Calendars page with its switch
### Changed


## [0.1.40] - 2026-11-08

### Changed

- Removing a legacy waste source no longer rewrites the addon's settings blob; a deleted legacy row is remembered and skipped by the migration.

## [0.1.39] - 2026-11-07

### Changed

- Rebuilt against updated dependencies.

## [0.1.38] - 2026-11-07

### Changed

- The waste sources migration now reaches its data only through the migration API, so it keeps working across version jumps

## [0.1.37] - 2026-11-07

### Changed

- Waste sources are managed in the Calendars list with a per-row Fetch now; the old source-list actions are removed
- The addon no longer declares an addon-level settings form; fetching all calendars is a Calendars page action
- The Calendars page no longer shows the old settings blurb; Fetch all now moved to the page header

## [0.1.36] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [0.1.35] - 2026-11-06

### Changed

- A boot after the credentials moved to the keychain no longer crash-loops the integrations runner

## [0.1.34] - 2026-11-06

### Changed

- Waste collection sources are now instances: add, edit, switch, test and delete them through the instances API (country, then service); credentials live in the keychain, and sources kept in the old settings are copied over once at startup
- Waste sources: credentials saved as plain text before the keychain move are re-saved through it, an unconverted source is named in the log and kept served from the old setting until the migration lands, and Test connection asks to configure a source that lacks required arguments
- Waste sources: a credential an older version saved as plain text is moved into the keychain from the record itself, sources not yet migrated are served beside the records while writes keep landing in records, and a redacted credential is never sent to a service
- Waste sources: plain-text credentials are moved into the keychain before the secret kind is declared and retried on the next start if that fails, and deleting a source also removes its row from the old sources setting
- A waste source's on/off switch now goes through the shared instance switch; the stored enabled flag and every reader are unchanged

## [0.1.33] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [0.1.32] - 2026-10-29

### Changed

- Runs in the shared integrations runner with the other low-traffic integration addons, saving one process of memory (restarting it restarts them together)

## [0.1.31] - 2026-10-27

### Changed

- Shown as "Waste Collection".

## [0.1.30] - 2026-10-27

### Added

- Waste Collection: Waste collection schedules via the vendored HACS waste_collection_schedule Python core — full source catalog as calendar-source.
- Provides the addon Waste Collection.
