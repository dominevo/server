# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- A board that cannot be reached is warned once when it fails and reported once when it connects, instead of a warning on every retry.
- The settings schemas carry catalog keys, so the forms show in Italian
- The addon name and description are translated; Italian included
- Each ESPHome board links to its own web page from the device page.
- The ESPHome Builder (editor, compile, install, logs) now runs inside the hub and opens as an admin-only app; secrets.yaml stays in the keychain.
- A system backup no longer carries the ESPHome Builder toolchain environments (builder/envs); the builder config stays backed up.
- An ESPHome board added by hand with a .local hostname now connects: the name is resolved with an mDNS query before each connection attempt.
- A board is now dialled on its IP first with its .local name as the fallback, the working address is learned and saved on connect, the device details show the board IP, and its web UI link keeps working while it is offline
- Boards found on the network carry their MAC address, name and address, so the hub recognises one that another integration already added.
- Needs server 0.1.260 or later, the first one with the change of form it offers
- A garage, a gate or a motorised door asks for confirmation before it moves
- Needs server 0.1.261 or later, the first one where a changed form stays
- A board with a single control (a plug, a light, a cover) becomes that device by itself. A board you already have changes the first time it connects after the update. Boards that are more than that, and gates, doors and garages by the name of the control or of the board, stay as they are; you can still pick or undo the form.

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

### Fixed

- ESPHome devices now receive their live state (switches, sensors, covers, buttons); every state update used to be dropped
- After the addon restarts, every ESPHome device of a connected board comes back online; before, the devices of a board that connected before they were restored were marked offline two minutes later.
- The change of a device's form now passes on the confirmation of its preview; a hub that asks for it refuses an older version of this addon and says to update it

### Added

- A board can become one of its switches, lights or covers: pick it in Customize > Form, with a preview of what moves and what is lost. Its sensors, buttons and settings stay its parts, and nothing changes by itself
- A board can become one of its switches, lights or covers: pick it in Customize > Form, with a preview of what moves and what is lost. Its sensors, buttons and settings stay its parts

## [0.1.1] - 2026-11-28

### Changed

- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-provider-esphome, restarting at version 0.1.0.

## [0.1.30] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [0.1.29] - 2026-11-24

### Changed

- ESPHome boards announce their MAC on scan results and adoption candidates, so a found board that is already adopted shows once

## [0.1.28] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [0.1.27] - 2026-11-20

### Changed

- ESPHome entities declare to the hub that their state arrives by push, so it never schedules a read; the hub's read after a command re-applies the board's last reported state

## [0.1.26] - 2026-11-18

### Changed

- Add device inside an integration offers the network scan

## [0.1.25] - 2026-11-17

### Changed

- ESPHome boards declare their MAC and node name as device identifiers

## [0.1.24] - 2026-11-17

### Changed

- Re-sync is now offered through the device's own resync capability

## [0.1.23] - 2026-11-17

### Changed

- A board that rejects its encryption key reads the key again from the key source once, and stores it if one was found; it fetches again only after the board has connected

## [0.1.22] - 2026-11-14

### Added

- ESPHome selects can step to the next, previous, first or last option

## [0.1.21] - 2026-11-13

### Changed

- An ESPHome IR transmitter records each send and each learn it attempts. Refusing because the board cannot learn is not stored as a failed learn.

## [0.1.20] - 2026-11-12

### Changed

- ESPHome IR transmitters report that they cannot learn and keep sending pulse trains

## [0.1.19] - 2026-11-12

### Changed

- Event devices declare their event vocabulary; each event is listed under its native name for now
- Event devices show readable event names, and common button events (press, long press, double press, release) are recognised as such

## [0.1.18] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [0.1.17] - 2026-11-08

### Changed

- The ESPHome board creation form keeps the encryption key and password as secrets.
- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [0.1.16] - 2026-11-06

### Changed

- Translations that were silently ignored because the catalog nested its keys are now loaded.

## [0.1.15] - 2026-11-06

### Changed

- Switching the integration on or off now applies at once and a disabled integration stays disabled after the update

## [0.1.14] - 2026-11-06

### Changed

- Internal: the registry status type no longer depends on the retired broker row type

## [0.1.13] - 2026-11-05

### Changed

- Boards are added from the integration page (found on the network, or by entering the host); the integration settings no longer list boards, and an encrypted board asks for its API encryption key only.

## [0.1.12] - 2026-11-05

### Changed

- Copying an integration into its record reads the leftover rows through the migration-only door and resolves their secrets in this addon

## [0.1.11] - 2026-11-05

### Fixed

- A board that connects while its devices are still being restored no longer tries to register each control twice, and a repeated entity stays one device.

## [0.1.10] - 2026-11-04

### Changed

- ESPHome integrations are kept as typed connection records: each board keeps its id and its own encryption key and password, moved once from the old integration settings

## [0.1.9] - 2026-11-02

### Changed

- ESPHome: an Import keys action reads each board's API encryption key from the ESPHome Builder through Home Assistant and reports every board it could not read, with the reason.

## [0.1.8] - 2026-11-02

### Changed

- ESPHome covers that can stop declare cover-stoppable so their stop control stays exported.

## [0.1.7] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [0.1.6] - 2026-10-30

### Changed

- ESPHome is now one integration holding several boards: add or remove a board without touching the others, each board keeps its own device and encrypted key; existing boards migrate automatically
- ESPHome shows its real logo
- ESPHome boards are found by the shared network scan, including on other subnets; several scanned boards can be picked at once

## [0.1.5] - 2026-10-28

### Changed

- Each ESPHome board service that takes only a pulse train becomes an infrared transmitter device; the list can be overridden per board.

## [0.1.4] - 2026-10-28

### Changed

- ESPHome boards' own actions (API services) can be listed and run, e.g. an IR blaster's send_raw_command

## [0.1.3] - 2026-10-28

### Changed

- Device value fields are named after their quantity instead of their unit; run the quantity-field migration after updating

## [0.1.2] - 2026-10-27

### Added

- First release: one broker per ESPHome board over the native API (Noise or plain), mDNS discovery, and adoption of a connected board as a container with a child per entity (switch, light, cover, button, number, select, event, sensor, text sensor, binary sensor, power meter).
- Bounded reconnect backoff; a refused key or password is reported as `auth-failed` and not retried.
