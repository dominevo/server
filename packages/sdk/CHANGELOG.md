# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.6] - 2026-12-30

### Changed

- A command's outcome is reported correctly when the socket client numbers its messages apart from the operation: a command that was sent is never reported as not sent.

## [0.1.5] - 2026-12-26

### Added

- A command refused for its size says so (`isMessageTooLargeError`) when it is certain that it did not run; before, its outcome was reported as unknown.

## [0.1.4] - 2026-12-25

### Changed

- `@trpc/client` 11.9 or later is declared as a peer dependency
- Aborting a command that was not sent yet takes it back, so it never runs; aborting one already sent ends the wait at once with the outcome reported as unknown
- A hub that accepts a connection and closes it at once is asked less and less often, instead of about once a second
- A command (unlock, open, arm) that cannot be sent within 5 seconds because the hub is not connected is given up with a clear error instead of running when the hub returns
- A command cut off before its answer is reported as unknown and never sent again. When the network drops without notice the connection looks open for up to about 16 seconds: a command given then may still run once the network is back
- A hub that was away for up to about 4 seconds is found again within 5 seconds: the first reconnect attempts are closer together

## [0.1.3] - 2026-12-08

### Changed

- The sign-in-free procedure list includes auth.onboardingStatus and auth.createFirstAdmin

## [0.1.2] - 2026-12-01

### Added

- Addons declare event kinds through eventKinds and emit them with emitAddonEvent

## [0.1.1] - 2026-11-28

### Changed

- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/sdk, restarting at version 0.1.0.

## [1.2.160] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.159] - 2026-11-17

### Changed

- normaliseIdentifiers turns a MAC, serial or vendor id into the stored identifier form and names every value it refuses.

## [1.2.158] - 2026-11-14

### Changed

- Rebuilt against updated dependencies.

## [1.2.157] - 2026-11-08

### Changed

- Comments and the addon template no longer name the retired addon-level settings hooks; they point at the scoped settings API.

## [1.2.156] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.155] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.154] - 2026-10-27

### Added

- The published package now includes its README and CHANGELOG.

## [1.2.153] - 2026-10-27

### Added

- Dominevo SDK (@dominevo/sdk).
