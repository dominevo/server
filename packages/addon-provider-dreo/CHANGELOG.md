# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.7] - 2027-01-01

### Fixed

- A sensor that has not been read yet has no value instead of 0, so a restart no longer leaves a false 0 in its history.

## [0.1.6] - 2026-12-30

### Changed

- Needs server 0.1.256 or later, the first one with the change of form it offers

### Fixed

- The change of a device's form now passes on the confirmation of its preview; a hub that asks for it refuses an older version of this addon and says to update it

## [0.1.5] - 2026-12-23

### Changed

- A Dreo fan is now one fan device instead of a container holding a fan. Existing fans merge by themselves at the update: the id, name, room, icon, automations, schedules and exports are kept, and the history and the own settings of the inner fan device are lost. Update the hub before this addon: an older hub would not carry the name, room and icon over

## [0.1.4] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.3] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.2] - 2026-11-29

### Changed

- Air circulator: set the fixed angle and the sweep bounds of both axes; values snap to 5 degrees and stay inside the model limits and minimum sweep width

## [0.1.1] - 2026-11-28

### Changed

- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-provider-dreo, restarting at version 0.1.0.

## [0.2.173] - 2026-11-27

### Changed

- Dreo fans and air circulators now offer their preset modes and horizontal/vertical oscillation, report temperature (and humidity where the model has it), and the speed slider reaches 100%.

## [0.2.172] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [0.2.171] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [0.2.170] - 2026-11-21

### Changed

- Dreo now runs on the maintained Python Dreo library (pydreo-community) through a bundled worker: state comes from the cloud push, a reconnect triggers a re-read, and a commanded value is held until the device confirms it

## [0.2.169] - 2026-11-20

### Changed

- Dreo devices declare to the hub that their state arrives by push, so it never schedules a read; after a command the hub's read only re-applies the library's cached state (it does not ask the cloud)

## [0.2.168] - 2026-11-18

### Changed

- Add device inside an integration lists only its own devices, with no network scan

## [0.2.167] - 2026-11-17

### Changed

- Appliances declare their cloud device id as an identifier, so the same device from another integration can be matched.

## [0.2.166] - 2026-11-17

### Changed

- Re-sync is now offered through the device's own resync capability

## [0.2.165] - 2026-11-15

### Changed

- The connection-lost alert opens this integration's own page instead of the integrations list

## [0.2.164] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [0.2.163] - 2026-11-09

### Changed

- Internal: the instance form comments and specs follow the one instance door

## [0.2.162] - 2026-11-08

### Changed

- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [0.2.161] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [0.2.160] - 2026-11-06

### Changed

- The separate connection-test capability is gone; the integration's own Test button now checks the saved or drafted settings

## [0.2.159] - 2026-11-06

### Changed

- Switching the integration on or off now applies at once and a disabled integration stays disabled after the update

## [0.2.158] - 2026-11-06

### Changed

- Its data migrations now run through the stable migration API, so an old migration keeps working after a version jump

## [0.2.157] - 2026-11-05

### Changed

- Dreo: the Test button on an account integration now signs in to the Dreo cloud, using the saved password when it is not retyped

## [0.2.156] - 2026-11-05

### Changed

- The Dreo integration offers the Test action it implements.

## [0.2.155] - 2026-11-05

### Changed

- Copying an integration into its record reads the leftover rows through the migration-only door and resolves their secrets in this addon

## [0.2.154] - 2026-11-04

### Changed

- Dreo accounts are now typed records under their integration; the password stays in the keychain and the legacy settings rows are moved and cleared on first start

## [0.2.153] - 2026-11-01

### Changed

- An integration deleted while its provider was down now has its orphan devices removed after two concordant reads of the integration list

## [0.2.152] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X
- Integration reconcile no longer removes devices when the integration list or settings read fails or is empty; devices are removed only on an explicit Deleted/Disabled event

## [0.2.151] - 2026-10-28

### Changed

- Device value fields are named after their quantity instead of their unit; run the quantity-field migration after updating

## [0.2.150] - 2026-10-27

### Added

- An alert when the Dreo sign-in is rejected

## [0.2.149] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [0.2.148] - 2026-10-27

### Added

- Dreo Provider: Dreo smart-device (fan / air-circulator / purifier / heater / humidifier) device-provider addon for Dominevo — wraps the @apocaliss92/nodedreo Dreo cloud client (REST + WebSocket).
- Provides the addon Dreo.
