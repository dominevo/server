# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.6] - 2026-12-29

### Changed

- The hub is told of the tailnet address only when it changes, no longer at every status check

## [0.1.5] - 2026-12-06

### Changed

- Code comments now name the current admin addresses; no behaviour change.

## [0.1.4] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.3] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.2] - 2026-11-30

### Changed

- The settings schemas carry catalog keys, so the forms show in Italian

## [0.1.1] - 2026-11-28

### Changed

- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-tailscale, restarting at version 0.1.0.

## [1.2.157] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.156] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.155] - 2026-11-19

### Changed

- Rebuilt against updated dependencies.

## [1.2.154] - 2026-11-07

### Changed

- Saving the Tailscale node form now reaches the tailnet record for the auth key and hostname through the scoped settings entry too.

## [1.2.153] - 2026-11-07

### Changed

- The standalone mesh connection test is gone; the tailnet instance's Test replaces it

## [1.2.152] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.151] - 2026-11-06

### Changed

- The Tailscale pre-auth key and hostname are now a Tailnet instance (migrated from the node settings on first boot); testing a tailnet reports validated, rejected or inconclusive.
- The old Tailscale node form now saves the pre-auth key and hostname onto the Tailnet instance.

## [1.2.150] - 2026-11-05

### Changed

- Tailscale client and ingress declare their settings through the node hook only; the settings forms and stored values are unchanged.

## [1.2.149] - 2026-11-03

### Changed

- Tailscale client and funnel settings are now per node; existing values are copied to the hub's own settings on first boot

## [1.2.148] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.2.147] - 2026-10-27

### Changed

- Shown as "Tailscale" and "Tailscale Funnel".

## [1.2.146] - 2026-10-27

### Added

- Tailscale: Tailscale bundle for Dominevo — joins the host to a tailnet (client) and exposes the hub via Serve/Funnel (ingress). Multi-entry npm package shipping 2 addons under a single bundle.
- Provides the addons Tailscale, Tailscale Funnel.
