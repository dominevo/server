# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.9] - 2027-01-01

### Changed

- After a failed relay credential fetch the addon waits before asking again (30 s, doubling up to 30 min), logs the failing stretch once, and tries at once when the account settings change.

## [0.1.8] - 2026-12-26

### Changed

- The tunnel always forwards to the hub on its own machine (127.0.0.1); the Local Address setting, which had no effect, is gone

## [0.1.7] - 2026-12-16

### Changed

- On an Apple Silicon Mac the tunnel downloads the native cloudflared build, so it works without Rosetta

## [0.1.6] - 2026-12-14

### Changed

- A system backup no longer carries the downloaded tunnel binary (bin/); it is fetched again on demand.

## [0.1.5] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.4] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included
- Removes unused translation entries; no change in behaviour.

## [0.1.3] - 2026-11-30

### Changed

- The Local origin section of the tunnel's node settings shows its own title in Italian instead of the custom-domain one.

## [0.1.2] - 2026-11-29

### Changed

- Changing the tunnel hostname in the settings now creates or repairs its DNS record, so the new address works without re-running the setup.

## [0.1.1] - 2026-11-28

### Changed

- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-cloudflare, restarting at version 0.1.0.

## [1.2.165] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.164] - 2026-11-24

### Changed

- Rebuilt against updated dependencies.

## [1.2.163] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.162] - 2026-11-19

### Changed

- Rebuilt against updated dependencies.

## [1.2.161] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [1.2.160] - 2026-11-08

### Changed

- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [1.2.159] - 2026-11-07

### Changed

- The Cloudflare tunnel writes its local origin through the node settings of network-access, to the same stored keys.

## [1.2.158] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.157] - 2026-11-05

### Changed

- Cloudflare tunnel writes its local origin through the node-scoped settings path; stored values are unchanged.

## [1.2.156] - 2026-11-04

### Changed

- The integration states its role (devices, services or both) to the Integrations page

## [1.2.155] - 2026-11-04

### Changed

- Cloudflare TURN now supports several accounts; the ICE servers of every enabled account are served together

## [1.2.153] - 2026-11-03

### Changed

- The Cloudflare tunnel is now one record on the Remote Access page (tokens in the keychain), and where it forwards to is a per-node setting; the old settings are moved automatically.

## [1.2.152] - 2026-11-02

### Changed

- Cloudflare TURN is configured as an account row on the TURN Servers page, with a Test button; the existing credentials move over on first start

## [1.2.151] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.2.150] - 2026-10-27

### Changed

- Shown as "Cloudflare TURN" (was "Cloudflare TURN Relay").

## [1.2.149] - 2026-10-27

### Added

- Cloudflare: Cloudflare bundle — Tunnel (network-access) + TURN relay (turn-provider). Multi-entry npm package shipping 2 addons under a single bundle.
- Provides the addons Cloudflare Tunnel, Cloudflare TURN.
