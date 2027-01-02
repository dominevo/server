# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.38] - 2027-01-02

### Changed

- A scan names the globals a hub app's phone bundle uses that a phone's engine does not have (crypto, document, parts of Intl), against a list measured in the viewer app; a spec runs it over every app of this repository

## [0.1.37] - 2027-01-02

### Changed

- build-rn-plugin strips the white space from an app's bundle (about a fifth smaller to download and compile); every name stays, so an error still names its function

## [0.1.36] - 2027-01-01

### Added

- The API tools know the YouTube and link-saving methods

## [0.1.35] - 2027-01-01

### Changed

- build-rn-plugin takes --zod-english-only, which leaves zod's other languages out of a viewer app (about 280 KB).

## [0.1.34] - 2027-01-01

### Changed

- The app skill describes how a phone keeps the builds of an app today (known by their digest, at most three copies) and no longer quotes an old host API number.

## [0.1.33] - 2026-12-31

### Changed

- A confirmation of a change, hub catalog tools included, works only for the hub and the saved login that saw its preview, and a tool can refuse to apply when the state changed since; refused calls that switch devices and camera functions name the tool to use

## [0.1.32] - 2026-12-31

### Changed

- The app build leaves dominevo-media-device to the viewer, so an app can use it on demand.

## [0.1.31] - 2026-12-30

### Changed

- The app build leaves react-native-svg to the viewer, so an app can draw lines and arcs (host API 37).

## [0.1.30] - 2026-12-29

### Changed

- The development assistant treats the engines of AI models at home as for administrators only, under their new names

## [0.1.29] - 2026-12-28

### Changed

- Building a native app also writes build.json: the host API it was made for and the host modules it needs.

## [0.1.28] - 2026-12-28

### Changed

- Assistants connected for development get a clear refusal, with the reason, for calls that move a device or handle credentials, positions or voice; the remaining new calls are left to the operator

## [0.1.27] - 2026-12-27

### Added

- Design an app or addon icon in the Dominevo family: a skill, the shared pieces, a check of the SVG, a preview next to the existing icons, and the install into the addon

## [0.1.26] - 2026-12-27

### Changed

- The weather forecast changes (places and source) are for the operator, not for an assistant's api_call.
- The assistant does not run the actions of a service by itself: that stays with the operator

## [0.1.25] - 2026-12-25

### Added

- The MCP keeps the notification-audience capability to operators.

## [0.1.24] - 2026-12-25

### Changed

- The API policy knows the rules of the apps (app-rules, notification-source) and the hand-over of the calendar digests

## [0.1.23] - 2026-12-24

### Changed

- The notification-answers capability is known to the hub (routing, caller stamp, API explorer and catalogue)

## [0.1.22] - 2026-12-24

### Changed

- The public MCP treats the notification inbox mutations (mark read, delete) as operator-only.
- The assistant's API tools treat notificationSend (an addon raising its own notification) as operator-only
- The API call policy treats the new aiAssist router as operator-only

## [0.1.21] - 2026-12-22

### Changed

- track-review skill: the triage step is now the hub's track_review_triage method
- api_call points an assistant at the placement tools instead of the raw area writes.

## [0.1.20] - 2026-12-22

### Removed

- The notification bucket API leaves the MCP call policy

## [0.1.19] - 2026-12-20

### Changed

- The MCP client lists hub tools from the hub catalog (mcp.listTools) and calls them generically

## [0.1.18] - 2026-12-20

### Changed

- New skill dominevo-app (page vs native app vs both, host API, i18n, versioning, fake-host test, deploy, refusal screens); scaffold addon --kind native-app and --kind app-page --native
- dominevo-app skill: a builtin's native app bundle lives under assets/<id>/ of the framework
- Removed the client-side track audit rules (analyzeTrack, FINDING_CODES); the hub answers the audit

### Fixed

- A scaffolded native app's bundle spec loads the bundle from a factory file instead of evaluating it with new Function

## [0.1.17] - 2026-12-18

### Changed

- The MCP API-call policy blocks the mediaPlayerCommands router like remote

## [0.1.16] - 2026-12-18

### Changed

- The developer MCP treats notification-group calls as operator-only

## [0.1.15] - 2026-12-15

### Changed

- The ops MCP treats notification bucket images as operator-only, like the rest of the bucket API.

## [0.1.14] - 2026-12-14

### Changed

- build-rn-plugin takes a dependency by its module export, so an app bundles only the files it imports from a package that ships a per-file build

## [0.1.13] - 2026-12-14

### Changed

- The secrets skill lists the full probe scrub set and the routing-key rule

## [0.1.12] - 2026-12-13

### Changed

- The generic API tool points the camera scan and adopt mutations at their curated MCP tools
- A confirm token dropped by a burst of more than 16 dry runs now says it was evicted, instead of reading as unknown or expired

## [0.1.11] - 2026-12-13

### Changed

- build-rn-plugin treats react-native-webview as a host module (host API 5) and bundles text assets

## [0.1.10] - 2026-12-13

### Changed

- New dominevo-develop build-rn-plugin command builds an addon's native viewer app bundle outside this repository, and the examples catalogue lists native-app examples.

## [0.1.9] - 2026-12-12

### Changed

- MCP secret scan no longer flags identifier keys such as deviceKey
- api_call: pipelineOrchestrator.startNodeBenchmark is owned by support_node_benchmark_start
- MCP confirm tokens state their lifetime (5 minutes) in the message that hands them out; HubClient exposes its base address
- The net-tools hosts, files and reach methods are classified operator-only in the API call policy.

## [0.1.8] - 2026-12-08

### Changed

- MCP: the list of secret fields a call still needs (incompleteUntilSecretSet) is no longer redacted to [REDACTED]
- Tool output keeps true/false flags such as hasSecret; only string values under secret-named keys are redacted
- The hub client carries the typed cap-routing reason of a refused call (capRouteReason)
- The curated owner of backup.upsertSchedule is the new configure_backup_schedule_set tool

## [0.1.7] - 2026-12-07

### Added

- Shared API catalogue parsing and the api_call gate (catalogue search, secret-field and destructive-operation refusal)

### Changed

- The API call policy is one reviewed classification table (callable, curated, operator-only, blocked) with a wider credential heuristic
- Wider credential detection (key words split on hyphen, underscore and camel case; PEM, provider token and signed-URL values) shared by the api_call gate and the audit redaction
- Credential detection judges nested hash values, accepts base64 and SRI digests as content hashes, recognises bcrypt and argon2 strings, and ignores descriptor keys such as signatureAlgorithm

## [0.1.6] - 2026-12-06

### Changed

- Addon validation no longer reports a package still on the previous manifest key.
- A scaffolded addon page now joins the System sidebar group.

## [0.1.5] - 2026-12-01

### Changed

- validate checks a page's utilitiesCss exists after the build and holds only Tailwind utilities (no preflight, theme or token declarations)
- scaffold_addon: target standalone (a self-contained repository), kind app-page (page remote, pages[], app-source, i18n, proxy stub), absolute directories honoured; validate refuses the legacy manifest key and checks a standalone page's utilitiesCss

## [0.1.4] - 2026-11-30

### Changed

- API index no longer lists the removed capabilities.getDeviceCapabilities

## [0.1.3] - 2026-11-30

### Changed

- mDNS hub discovery reads the hub's LAN http and public addresses (httpUrl, publicUrl, publicUrls)

## [0.1.2] - 2026-11-29

### Changed

- Source comments and the bundled skill now cite the viewer checkout at viewer/ instead of its previous path (no behaviour change)

## [0.1.1] - 2026-11-28

### Changed

- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/develop, restarting at version 0.1.0.

## [0.1.60] - 2026-11-26

### Changed

- The logs export tool takes zip: true to save the export as a .zip and still summarises the lines inside.

## [0.1.59] - 2026-11-25

### Removed

- Every hub tool authenticates through the dominevo login session only: --token, --token-file and DOMINEVO_TOKEN were removed; the new hub-access skill says how.

### Changed

## [0.1.58] - 2026-11-23

### Changed

- Setup wizard text is no longer mangled by the output scrubber, and a secret flag on a schema field is kept

## [0.1.57] - 2026-11-22

### Changed

- The hub connection states which saved session (user and hub) it acts as

## [0.1.56] - 2026-11-21

### Changed

- Concurrent tools (hub.mjs, deploy, the ops MCP) no longer revoke the shared login session: a session refresh now takes a cross-process lock and reuses a rotation another process already made

## [0.1.55] - 2026-11-19

### Changed

- An instance's on/off switch is read from the hub registry row, and moved there from the record on first boot

## [0.1.54] - 2026-11-16

### Changed

- Shared hub downloader and logs-export helpers for the MCP servers
- The capability skill asks you to audit the device card, the device row and the viewer accessory row a device capability change reaches, and records it in the done-gate

## [0.1.53] - 2026-11-12

### Changed

- The exporter scaffold implements setExposedName.

## [0.1.52] - 2026-11-10

### Added

- Hub discovery reads the hub id a hub announces on the LAN

## [0.1.51] - 2026-11-08

### Changed

- The addon scaffolds for an integration, a service and an exporter now declare their instance kind, so a generated addon loads

## [0.1.50] - 2026-11-08

### Changed

- The addon authoring skill no longer names the deleted addon-level settings hooks.

## [0.1.49] - 2026-11-07

### Changed

- The addon scaffold teaches the scoped settings declaration instead of naming the retired global settings hook

## [0.1.48] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [0.1.47] - 2026-11-06

### Changed

- Reads the instance switch through the shared isInstanceEnabled helper; behaviour unchanged

## [0.1.46] - 2026-11-05

### Fixed

- The exporter scaffold no longer stubs empty device-settings methods.

## [0.1.45] - 2026-11-05

### Changed

- scaffold_addon gains device-integration, service-integration and exporter kinds built on typed integration instances; find_example points at the real implementations and the public addon-examples; traps list the integration rules

## [0.1.44] - 2026-11-01

### Changed

- dominevo-secrets skill: the external keychain master key is the fixed mounted path /run/secrets/dominevo-master-key, not a config.yaml key

## [0.1.43] - 2026-11-01

### Changed

- Skills and scaffolds updated for the single framework package and the required server minimum

## [0.1.42] - 2026-11-01

### Changed

- The login hints now name the browser approval for a terminal with no TTY
- A saved sign-in session file is written atomically and always ends up 0600, even over a loose existing file
- Skills and scaffolds updated for the single framework package and the required server minimum

## [0.1.41] - 2026-10-30

### Changed

- The mutation gate redacts tool arguments (credential-named keys, declared secrets, scrub patterns) before its audit line is written

## [0.1.40] - 2026-10-30

### Changed

- Shared MCP helpers (query gate, two-step mutation gate, secret scrubbing, hub connection) now live here for the CLI and operator MCPs
- Shared read-only track-audit rules and hub wire schemas for the public MCP

## [0.1.39] - 2026-10-28

### Changed

- Agent discovery reads the display name an agent advertises

## [0.1.38] - 2026-10-27

### Changed

- The addon skill documents the standard session-lost alert for cloud integrations

## [0.1.37] - 2026-10-27

### Added

- The published package now includes its README and CHANGELOG.

### Changed

- The dominevo-addon skill explains how to write a changelog entry with changelog:add.

## [0.1.36] - 2026-10-27

### Added

- Dominevo Develop: Dominevo developer tooling — catalogue, scaffold, validate, and example lookup shared by the CLI and MCP server.
