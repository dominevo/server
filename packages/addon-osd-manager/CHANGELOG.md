# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.8] - 2026-12-11

### Changed

- The camera OSD dialog opens on a General tab with a position picker for virtual layers; each virtual layer now has its own tab named after its position.
- An overlay binding schedule can use sunrise/sunset windows.
- OSD time gates honour the season and holiday clause

### Fixed

- Accent-coloured text now uses the AA-contrast text token, readable in the light theme

## [0.1.7] - 2026-12-07

### Changed

- Cameras can carry virtual overlay layers: text rendered on the hub with no character limit, never written to the camera.
- The OSD manager page has a Virtual layers section per camera: add, edit and remove text lines placed at any of nine positions on the live picture, with no length limit.

## [0.1.6] - 2026-12-06

### Changed

- The addon page now sits in the Cameras sidebar group

## [0.1.5] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.4] - 2026-12-02

### Changed

- Each layer of a camera's OSD now has its own tab.

## [0.1.3] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.2] - 2026-11-30

### Changed

- The settings schemas carry catalog keys, so the forms show in Italian
- Page text bypassing the translation call is now marked as non-translatable (units, flags, dev shells); no visible change

## [0.1.1] - 2026-11-28

### Changed

- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-osd-manager, restarting at version 0.1.0.

## [0.1.324] - 2026-11-27

### Changed

- The camera on-screen-display switch is documented as a live control (no behaviour change)

## [0.1.323] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [0.1.322] - 2026-11-22

### Changed

- Tables fold their columns on a phone instead of scrolling sideways: each column declares what it becomes under 640 px.

## [0.1.321] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [0.1.320] - 2026-11-16

### Changed

- Each OSD layer of a camera is its own bordered section with its own source choice; a layer's edit saves only that layer.

## [0.1.319] - 2026-11-15

### Changed

- Each camera layer is its own section: None, a named template, or Customize with the shared template field.

## [0.1.318] - 2026-11-11

### Changed

- Rebuilt against updated dependencies.

## [0.1.317] - 2026-11-10

### Changed

- An OSD slot's text is now a device template ({{ garage.temperature | unit('°C') | round(1) }}, with {% if %}); the clock and the last person/plate are the template variables now, camera.lastPerson and camera.lastPlate. Existing bindings and named templates are converted automatically on first start; a slot is re-rendered when a device its text reads changes, at most every few seconds, and a failed render keeps the last text on the camera.
- OSD texts migrated onto device templates now cut decimals like before (new trunc filter), skip one bad row instead of blocking every camera, and read the same whether or not the device is online

## [0.1.316] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [0.1.315] - 2026-11-05

### Changed

- OSD manager tick setting is declared on the cluster hook; the form and stored value are unchanged.

## [0.1.314] - 2026-11-02

### Changed

- The page no longer bundles the UI library; the admin UI provides it, so the page stays unchanged when the library changes.

## [0.1.313] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.312] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.311] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.310] - 2026-11-01

### Changed

- The addon page now ships a list of the library modules it bundles, so a library change the page never reaches no longer republishes it

## [0.1.309] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [0.1.308] - 2026-10-31

### Changed

- Admin and addon pages use the library's form controls (Button, Input, Select, Textarea, Checkbox) instead of the browser's; no visible change beyond slightly tighter fields

## [0.1.307] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [0.1.306] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [0.1.305] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [0.1.304] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [0.1.303] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.302] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.301] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.300] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [0.1.299] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.298] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.297] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.296] - 2026-10-29

### Changed

- Runs in the shared integrations runner with the other low-traffic integration addons, saving one process of memory (restarting it restarts them together)

## [0.1.295] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.294] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.293] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.292] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.291] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [0.1.290] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [0.1.289] - 2026-10-28

### Changed

- Device value fields are named after their quantity instead of their unit; run the quantity-field migration after updating

## [0.1.288] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [0.1.287] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [0.1.286] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [0.1.285] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [0.1.284] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [0.1.283] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [0.1.282] - 2026-10-27

### Added

- OSD Manager: Binds camera on-screen-display slots to live state and recognitions.
- Provides the addon OSD Manager.
