# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- The change of a device's form now passes on the confirmation of its preview; a hub that asks for it refuses an older version of this addon and says to update it

## [0.1.5] - 2026-12-01

### Changed

- Vehicle consumable labels can be translated in notifications

## [0.1.4] - 2026-12-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.3] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.2] - 2026-11-30

### Changed

- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.
- The settings schemas carry catalog keys, so the forms show in Italian

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-provider-kia, restarting at version 0.1.0.

## [0.1.1] - 2026-11-22

### Changed

- New Kia Connect provider: adopt your Kia (or Hyundai / Genesis) car and read its odometer, range, fuel, doors, tyre warnings, service distance and position, with a daily call budget so the maker cloud never locks the account.
