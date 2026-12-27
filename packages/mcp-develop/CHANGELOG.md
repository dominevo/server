# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.7] - 2026-12-27

### Added

- Four icon tools for an AI client: icon_kit, check_icon, preview_icons and install_icon

## [0.1.6] - 2026-12-22

### Changed

- track_funnel is no longer a local tool: the hub serves it from its tool catalog (pipelineAnalytics.getTrackFunnel)
- occupancy_audit and the analysis option are removed: the hub serves the occupancy_audit tool from its catalog.
- track_review_triage moved to the hub tool catalog; the local copy of its ranking is removed

## [0.1.5] - 2026-12-20

### Changed

- scaffold_addon takes kind native-app and native: true; list_skills / get_skill serve dominevo-app

## [0.1.4] - 2026-12-19

### Changed

- Added read-only track_funnel and occupancy_audit tools that answer with an issue-ready report and server log excerpts; log lines in the report are scrubbed of tokens, passwords and bearer credentials, and the header names the time zone used

## [0.1.3] - 2026-12-14

### Changed

- new addon_gate tool runs the addon gate (links, manifest, secrets, casts, ui, format, i18n, changelog, requires.server) on an addon in its own repository
- The validate_addon tool description no longer mentions the previous manifest key.

## [0.1.2] - 2026-12-01

### Changed

- scaffold_addon accepts target standalone and kind app-page

## [0.1.1] - 2026-11-28

### Changed

- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/mcp-develop, restarting at version 0.1.0.

## [0.1.33] - 2026-11-25

### Changed

- Track review tools now use the saved dominevo login session (hub address, credential, TLS) when no DOMINEVO_HUB_* variables are set, and refuse the write tools up front without an admin login.

### Removed

- Track review uses the dominevo login session; DOMINEVO_HUB_TOKEN and DOMINEVO_HUB_TOKEN_FILE are no longer read.

## [0.1.32] - 2026-11-20

### Changed

- The standalone dominevo-mcp-develop server binary is retired in favour of `dominevo mcp --toolsets develop`; the package stays as the library behind that toolset, and registerDevelopTools takes options to register a subset

## [0.1.31] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [0.1.30] - 2026-11-05

### Changed

- scaffold_addon accepts the integration kinds device-integration, service-integration and exporter

## [0.1.29] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [0.1.28] - 2026-10-30

### Changed

- Deprecated: use `dominevo mcp --toolsets develop`; the package stays as an alias for one release

## [0.1.27] - 2026-10-27

### Added

- The published package now includes its README and CHANGELOG.

## [0.1.26] - 2026-10-27

### Added

- Dominevo Develop MCP: MCP server for Dominevo plugin authors — catalogue, scaffold, validate, find_example, and track review (wraps @dominevo/develop).
