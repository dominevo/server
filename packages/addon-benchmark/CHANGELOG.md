# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.8] - 2026-12-26

### Fixed

- The image test says when the chosen image is too large to send.

## [0.1.7] - 2026-12-14

### Fixed

- Accent-coloured text now uses the AA-contrast text token, readable in the light theme

## [0.1.6] - 2026-12-10

### Changed

- The benchmark device picker is the shared selector

## [0.1.5] - 2026-12-07

### Changed

- Secondary and hint text is readable again: text that used an opacity modifier on a foreground token now uses the quieter token itself, so it meets contrast in both themes

## [0.1.4] - 2026-12-06

### Changed

- The addon page now sits in the Cameras sidebar group

## [0.1.3] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.2] - 2026-11-30

### Changed

- Page text bypassing the translation call is now marked as non-translatable (units, flags, dev shells); no visible change

## [0.1.1] - 2026-11-28

### Changed

- Benchmark is no longer offered as an app in the shell drawer; it stays in the addon pages navigation
- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-benchmark, restarting at version 0.1.0.

## [1.2.318] - 2026-11-26

### Changed

- Benchmark page: a Suggested defaults card suggests the cluster detection stream profile and rate, applied only on confirmation

## [1.2.317] - 2026-11-26

### Changed

- Its page is now also an admin-only app in the viewer shell drawer (the same page, offered through app-source).

## [1.2.316] - 2026-11-22

### Changed

- Tables fold their columns on a phone instead of scrolling sideways: each column declares what it becomes under 640 px.

## [1.2.315] - 2026-11-22

### Added

- The Node benchmark page can measure decode capacity and lists the decode results (stream, decoder, streams held).

## [1.2.314] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.313] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [1.2.312] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.311] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [1.2.310] - 2026-11-02

### Changed

- The page no longer bundles the UI library; the admin UI provides it, so the page stays unchanged when the library changes.

## [1.2.309] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.308] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.307] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.306] - 2026-11-01

### Changed

- The addon page now ships a list of the library modules it bundles, so a library change the page never reaches no longer republishes it

## [1.2.305] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.2.304] - 2026-10-31

### Changed

- Admin and addon pages use the library's form controls (Button, Input, Select, Textarea, Checkbox) instead of the browser's; no visible change beyond slightly tighter fields

## [1.2.303] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.302] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.301] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.300] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.299] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.298] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.297] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.296] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.2.295] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.294] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.293] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.292] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.291] - 2026-10-29

### Added

- Benchmark addon loads about 125 MB lighter: it no longer evaluates the whole pipeline schema graph at start

## [1.2.290] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.289] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.2.288] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.287] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.286] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.285] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.284] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.283] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.282] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.281] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.280] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.279] - 2026-10-27

### Added

- Benchmark: Benchmark page: measure what one node can carry (the orchestrator's node benchmark), inspect one image or one sound.
- Provides the addon Benchmark.
