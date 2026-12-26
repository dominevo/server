# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.5] - 2026-12-26

### Changed

- Cameras found on the network carry the identity they announce, so the hub recognises one that another integration already added.

## [0.1.4] - 2026-12-14

### Changed

- Add device shows Enter parameters for ONVIF again (manual creation by IP)

## [0.1.3] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.2] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.1] - 2026-11-28

### Changed

- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-provider-onvif, restarting at version 0.1.0.

## [1.2.164] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.163] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.162] - 2026-11-21

### Changed

- Camera reachability (online/offline) is probed when the hub schedules it, every 30 s, instead of on the camera's own timer; going offline still takes three missed probes

## [1.2.161] - 2026-11-18

### Changed

- Add device inside an integration offers the network scan

## [1.2.160] - 2026-11-17

### Changed

- ONVIF cameras declare their manufacturer serial, interface MACs and host as device identifiers

## [1.2.159] - 2026-11-14

### Changed

- A network scan now marks a camera this provider already owns as already added instead of offering it again

## [1.2.158] - 2026-11-08

### Changed

- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [1.2.157] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.156] - 2026-11-06

### Changed

- Switching the integration on or off now applies at once and a disabled integration stays disabled after the update

## [1.2.155] - 2026-11-05

### Changed

- Copying an integration into its record reads the leftover rows through the migration-only door and resolves their secrets in this addon

## [1.2.154] - 2026-11-04

### Changed

- ONVIF is now an integration instance of its own and runs on the hub only; cameras that named no integration are claimed to it on first start

## [1.2.153] - 2026-11-03

### Changed

- The addon-wide default username and password are removed and the stored password is cleared from the keychain; discovered cameras are no longer pre-filled with them, so enter each camera's credentials when adopting it

## [1.2.152] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.2.151] - 2026-10-30

### Changed

- Cameras are found by the shared network scan (WS-Discovery); the discovery timeout setting is gone

## [1.2.150] - 2026-10-27

### Changed

- Shown as "ONVIF" (was "ONVIF Camera Provider").

## [1.2.149] - 2026-10-27

### Added

- ONVIF: ONVIF camera device provider addon for Dominevo.
- Provides the addon ONVIF.
