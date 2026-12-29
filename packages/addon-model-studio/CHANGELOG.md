# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.8] - 2026-12-29

### Changed

- Imports, uploads and conversions are refused when they do not fit above the free space limit of the models folder.

## [0.1.7] - 2026-12-15

### Changed

- Rebuilt against updated dependencies.

## [0.1.6] - 2026-12-14

### Changed

- Hardware slots (gpu/npu/coral/nvidia) are read in one compat adapter that turns them into compute units; every other reader asks the units (planning#1002 P5a)

### Fixed

- Accent-coloured text now uses the AA-contrast text token, readable in the light theme

## [0.1.5] - 2026-12-08

### Changed

- Activating a model no longer stores the derived default of an inference device, so the CPU default of a CPU-only node does not stay on after an accelerator is added

## [0.1.4] - 2026-12-06

### Changed

- The addon page now sits in the Cameras sidebar group

## [0.1.3] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.2] - 2026-11-30

### Changed

- The settings schemas carry catalog keys, so the forms show in Italian
- Catalog source names on the Model Studio page are translated (Italian)

## [0.1.1] - 2026-11-28

### Changed

- Models, the trainer and the benchmark clips are now fetched from the Dominevo Hugging Face repos (Dominevo/dominevo-models, dominevo-trainer, dominevo-bench-clips)
- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.
- Imports the Node-only helpers it uses from @dominevo/types/node; no behaviour change
- Model Studio is no longer offered as an app in the shell drawer; it stays in the addon pages navigation

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-model-studio, restarting at version 0.1.0.

## [1.1.350] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.1.349] - 2026-11-26

### Changed

- Its page is now also an admin-only app in the viewer shell drawer (the same page, offered through app-source).

## [1.1.348] - 2026-11-22

### Changed

- Tables fold their columns on a phone instead of scrolling sideways: each column declares what it becomes under 640 px.

## [1.1.347] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.1.346] - 2026-11-11

### Changed

- Rebuilt against updated dependencies.

## [1.1.345] - 2026-11-07

### Changed

- The plus catalog API key and the cluster model picks are saved through the scoped settings API

## [1.1.344] - 2026-11-07

### Changed

- Model Studio reads the cluster step models from the orchestrator's scoped cluster values

## [1.1.343] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.1.342] - 2026-11-05

### Changed

- Model Studio catalog API key is declared on the cluster hook; the form and stored value are unchanged.

## [1.1.341] - 2026-11-02

### Changed

- The page no longer bundles the UI library; the admin UI provides it, so the page stays unchanged when the library changes.

## [1.1.340] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.1.339] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.1.338] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.1.337] - 2026-11-01

### Changed

- The addon page now ships a list of the library modules it bundles, so a library change the page never reaches no longer republishes it

## [1.1.336] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.1.335] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.1.334] - 2026-10-31

### Changed

- Admin and addon pages use the library's form controls (Button, Input, Select, Textarea, Checkbox) instead of the browser's; no visible change beyond slightly tighter fields

## [1.1.333] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.1.332] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.1.331] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.1.330] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.1.329] - 2026-10-31

### Changed

- Forgetting a node now removes its entries from the model Library 'On nodes' list

## [1.1.328] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.1.327] - 2026-10-30

### Changed

- Model Studio Installed: cluster-wide models are listed on the hub only, every row names its device (CPU and YAMNet included), and a node with every inference device disabled says so

## [1.1.326] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.1.325] - 2026-10-30

### Changed

- Rebuilt against updated dependencies.

## [1.1.324] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.1.323] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.1.322] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.1.321] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.1.320] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.1.319] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.1.318] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.1.317] - 2026-10-29

### Changed

- Rebuilt against updated dependencies.

## [1.1.316] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.1.315] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.1.314] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.1.313] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.1.312] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.1.311] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.1.310] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.1.309] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.1.308] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.1.307] - 2026-10-27

### Added

- Model Studio: Custom detection model registry, conversion & distribution for Dominevo.
- Provides the addon Model Studio.
