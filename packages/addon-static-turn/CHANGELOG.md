# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

- Renamed to Dominevo: the package is now published as @dominevo/addon-static-turn, restarting at version 0.1.0.

## [1.2.150] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.149] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.148] - 2026-11-19

### Changed

- Rebuilt against updated dependencies.

## [1.2.147] - 2026-11-08

### Changed

- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [1.2.146] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.145] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.144] - 2026-11-04

### Changed

- The instances state their role (service connections) so the Integrations page lists the addon correctly

## [1.2.143] - 2026-11-02

### Changed

- TURN servers are now records on the TURN Servers page: add several servers, each with its own switch; the existing server moves over on first start

## [1.2.142] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.2.141] - 2026-10-27

### Changed

- Shown as "TURN Server" (was "Static TURN (coturn / custom)").

## [1.2.140] - 2026-10-27

### Added

- TURN Server: Static / self-hosted (coturn) TURN provider for Dominevo.
- Provides the addon TURN Server.
