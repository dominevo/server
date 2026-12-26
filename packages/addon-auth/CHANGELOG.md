# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.11] - 2026-12-26

### Changed

- The limit on sign-ins in progress counts each client by the address the hub worked out

## [0.1.10] - 2026-12-25

### Changed

- Its widgets have Italian names and descriptions

## [0.1.9] - 2026-12-14

### Changed

- The OIDC provider settings list the callback URI to register for every hub address, each with a copy button, and a provider refusal at the callback now ends on the login page naming the exact URI to register.
- An OIDC provider refusal at the callback is answered only to the browser that started the sign-in; any other browser gets a plain error.

## [0.1.8] - 2026-12-14

### Fixed

- Accent-coloured text now uses the AA-contrast text token, readable in the light theme

## [0.1.7] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.6] - 2026-12-03

### Changed

- OIDC sign-in connections saved before 2026-11-02 reappear and keep their client secret; passkeys reappear too.

## [0.1.5] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.4] - 2026-11-30

### Changed

- The OIDC connection form and the passkey relying-party settings now show in the operator's language, with an Italian catalog.

## [0.1.3] - 2026-11-30

### Changed

- Passkeys now record the domain they were registered on, and a passkey bound to a domain the hub no longer uses is reported as orphaned.

## [0.1.2] - 2026-11-29

### Changed

- The Dominevo app link and the hosted viewer are now viewer.dominevo.app.

## [0.1.1] - 2026-11-28

### Changed

- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-auth, restarting at version 0.1.0.

## [1.2.184] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.183] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.182] - 2026-11-10

### Changed

- OIDC connection form: the identity section carries the setup steps that used to sit on the Authentication page

## [1.2.181] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [1.2.180] - 2026-11-09

### Changed

- Rebuilt against updated dependencies.

## [1.2.179] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [1.2.178] - 2026-11-07

### Changed

- OpenID Connect connections are instances of the sign-in function: an operator-chosen id, a per-connection On/Off switch, and the client secret stays in the keychain
- Passkey relying-party settings are cluster settings of the login-method capability
- The passkey settings page no longer shows the live address hint; a static note says an empty relying-party ID is derived from the Network page

## [1.2.177] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.176] - 2026-11-05

### Changed

- The OIDC addon no longer declares an empty settings form; connections are managed as records.

## [1.2.175] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.2.174] - 2026-10-31

### Changed

- Admin and addon pages use the library's form controls (Button, Input, Select, Textarea, Checkbox) instead of the browser's; no visible change beyond slightly tighter fields

## [1.2.173] - 2026-10-31

### Changed

- Authentication addons are now hub-only: they are removed from agents that still carry them

## [1.2.172] - 2026-10-30

### Changed

- OIDC connections with a client secret save again: each write touches only its own connection

## [1.2.171] - 2026-10-30

### Changed

- Editing, deleting or adding an OIDC connection no longer fails with a foreign secret marker error, and a connection without a client secret (public client) is accepted

## [1.2.170] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.169] - 2026-10-27

### Added

- Authentication: Authentication bundle — OIDC and WebAuthn/passkey. Multi-entry npm package shipping 2 addons under a single bundle; each addon keeps its own id, capabilities, and runner.
- Provides the addons OpenID Connect, Passkey.
