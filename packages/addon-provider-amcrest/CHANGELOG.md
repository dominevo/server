# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.7] - 2026-12-26

### Changed

- Recorded clips and their previews ask for the camera's access. Update the server first.

## [0.1.6] - 2026-12-26

### Changed

- Cameras found on the network carry the identity they announce, so the hub recognises one that another integration already added.

## [0.1.5] - 2026-12-14

### Changed

- A system backup no longer carries the clip playback scratch (clip-media/).

## [0.1.4] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.3] - 2026-12-03

### Changed

- The media and action routes the viewer app uses are declared viewer, so non-admin viewer accounts keep live view, clips and notifications.

## [0.1.2] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.1] - 2026-11-28

### Changed

- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-provider-amcrest, restarting at version 0.1.0.

## [0.2.179] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [0.2.178] - 2026-11-26

### Changed

- The stream catalog logs every encode fact it read per stream (codec, profile, resolution, fps, GOP, bitrate) and warns with the reason when the read fails

## [0.2.177] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [0.2.176] - 2026-11-21

### Changed

- Camera reachability (online/offline) is probed when the hub schedules it, every 30 s, instead of on the camera's own timer; going offline still takes three missed probes

## [0.2.175] - 2026-11-18

### Changed

- Add device inside an integration offers the network scan

## [0.2.174] - 2026-11-18

### Changed

- Dahua cameras without lighting or an SD card no longer lose their settings and clips.

## [0.2.173] - 2026-11-17

### Changed

- Amcrest cameras declare their serial, MAC and host as device identifiers

## [0.2.172] - 2026-11-14

### Changed

- A network scan now marks a camera this provider already owns as already added instead of offering it again

## [0.2.171] - 2026-11-13

### Fixed

- Dahua and Amcrest smart events (person, vehicle, tripwire, intrusion) now start and stop motion recordings the same way ordinary motion does.
- Overlapping camera motion events stay on until the last one stops, and a momentary event turns itself off after a few seconds.

## [0.2.170] - 2026-11-08

### Changed

- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [0.2.169] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [0.2.168] - 2026-11-06

### Changed

- Switching the integration on or off now applies at once and a disabled integration stays disabled after the update

## [0.2.167] - 2026-11-06

### Changed

- Its data migrations now run through the stable migration API, so an old migration keeps working after a version jump

## [0.2.166] - 2026-11-05

### Changed

- Copying an integration into its record reads the leftover rows through the migration-only door and resolves their secrets in this addon

## [0.2.165] - 2026-11-04

### Changed

- The amcrest integration is now a typed integration instance and its devices are claimed to it

## [0.2.164] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [0.2.163] - 2026-10-30

### Changed

- The Amcrest icon is no longer distorted
- Cameras are found by the shared network scan (WS-Discovery and a CGI probe confirmed with the scan credentials); the scan-options subnet field is gone

## [0.2.162] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [0.2.161] - 2026-10-27

### Added

- Amcrest Provider: Amcrest/Dahua camera device provider addon for Dominevo — Dahua CGI over HTTP(S) with digest auth (snapshot, RTSP catalog, PTZ, image/day-night config).
- Provides the addon Amcrest.
