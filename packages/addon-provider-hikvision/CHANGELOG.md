# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.14] - 2027-01-01

### Changed

- Intercom runs on werift 0.29.5, the version the hub provides

## [0.1.13] - 2026-12-30

### Changed

- Clips played from the camera have their sound from the start
- A clip can be played from any position, and a clip that is closed while it opens gives the camera's playback back at once
- A clip whose sound stops or has gaps keeps playing, and the sound is back with the pictures within about a second of coming again
- Stopping or updating the addon ends the clips that play, so the camera can play another one at once

## [0.1.12] - 2026-12-30

### Changed

- One person talks through a camera at a time: a second one is told that it is busy, and whoever is talking is not cut off

### Fixed

- The camera shows that nobody talks when a new talk could not start

## [0.1.11] - 2026-12-26

### Changed

- What a siren can be asked for is answered at once from the last known options, and the camera is asked for them at most every five minutes.

## [0.1.10] - 2026-12-26

### Changed

- Recorded clips and their previews ask for the camera's access. Update the server first.

## [0.1.9] - 2026-12-26

### Changed

- Cameras found on the network carry the identity they announce, so the hub recognises one that another integration already added.

## [0.1.8] - 2026-12-24

### Changed

- A camera whose channel list cannot be read keeps its last known streams and is asked again on a backoff; an unreachable camera at boot gets the main and sub pair without it being remembered and real channels replace it within about a minute of the camera appearing; changing the address or credentials forgets the old channels

## [0.1.7] - 2026-12-14

### Changed

- A camera whose password was lost waits for the credential instead of dialling with an empty one, and connects as soon as it is saved

## [0.1.6] - 2026-12-14

### Changed

- A system backup no longer carries the clip playback scratch and thumbnails (clip-media/, clip-thumbs/).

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

- Rebuilt against updated dependencies.
### Changed


## [0.1.1] - 2026-11-28

### Changed

- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-provider-hikvision, restarting at version 0.1.0.

## [1.2.196] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.195] - 2026-11-24

### Changed

- A Hikvision camera is marked probed once its capability probe succeeds, and a failed probe logs its reason

## [1.2.194] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.193] - 2026-11-21

### Changed

- Camera reachability, the OSD snapshot and the floodlight state are read when the hub schedules it (every 30 s) instead of on the camera's own timers; after a floodlight command the hub shows the commanded value, then confirms it with a read 3 s and 10 s later

## [1.2.192] - 2026-11-20

### Changed

- A Hikvision camera's PTZ, autotrack, two-way audio and reboot features now follow the caps the camera registers, instead of a list the driver kept

## [1.2.191] - 2026-11-19

### Changed

- Siren no longer hand-sets the motion-trigger feature; it follows the bound cap

## [1.2.190] - 2026-11-18

### Changed

- Add device inside an integration offers the network scan

## [1.2.189] - 2026-11-17

### Changed

- The siren declares that it counts seconds and refuses a trigger in plays
- Cameras also declare their MAC, serial and IP as device identifiers (the hardware metadata is unchanged); a network read that fails keeps the MAC and IP declared before.

## [1.2.188] - 2026-11-16

### Changed

- Siren: timed trigger with a countdown, and motion-triggered audio alarm (VMD beep linkage); a siren toggled outside Dominevo is not tracked until the next trigger or stop

## [1.2.187] - 2026-11-14

### Changed

- A network scan now marks a camera this provider already owns as already added instead of offering it again

## [1.2.186] - 2026-11-08

### Changed

- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [1.2.185] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.184] - 2026-11-06

### Changed

- Switching the integration on or off now applies at once and a disabled integration stays disabled after the update

## [1.2.183] - 2026-11-06

### Changed

- Its data migrations now run through the stable migration API, so an old migration keeps working after a version jump

## [1.2.182] - 2026-11-05

### Changed

- Copying an integration into its record reads the leftover rows through the migration-only door and resolves their secrets in this addon

## [1.2.181] - 2026-11-04

### Changed

- The Hikvision integration is now a typed integration instance and the Hikvision devices are claimed to it

## [1.2.180] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.2.179] - 2026-10-30

### Changed

- Cameras are found by the shared network scan (WS-Discovery and an ISAPI probe confirmed with the scan credentials); the scan-options subnet field is gone

## [1.2.178] - 2026-10-28

### Changed

- Device value fields are named after their quantity instead of their unit; run the quantity-field migration after updating

## [1.2.177] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.176] - 2026-10-27

### Added

- Hikvision Provider: Hikvision camera device provider addon for Dominevo — ISAPI over HTTP(S) with digest auth (snapshot, alarm stream, RTSP discovery).
- Provides the addon Hikvision.
