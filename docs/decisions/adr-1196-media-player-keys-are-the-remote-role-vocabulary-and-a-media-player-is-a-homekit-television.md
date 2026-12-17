---
id: D1196
title: Media-player keys are the remote role vocabulary, and a media player is a HomeKit Television
status: accepted
date: 2026-12-17
supersedes:
applies-to:
  - packages/types/src/capabilities/media-player.cap.ts
  - packages/types/src/remote/remote-roles.ts
  - packages/system/src/builtins/core-blocks/core-blocks.addon.ts
  - packages/addon-export-hap/src/mappers/builders/television/**
---

## Context

A media player exposed only its fixed command set, and a HomeKit export that needs remote-style keys had
nowhere to ask for them. The remote already has a role vocabulary (`REMOTE_KNOWN_ROLES`, including the
colour roles and `custom:<key>`), so a second key list for media players would drift from it. Power is
a separate question: the power button is not the power state, so a writable Active characteristic is
only honest where the system reads a power state.

## Decision

A media-player key is a remote role. `media-player.sendKey` takes a key from `REMOTE_KNOWN_ROLES`
(including `custom:<key>`) and answers `sent` or `refused` (`unsupported-key`, `action-failed`);
`media-player.listKeys` answers the keys the device accepts now. No second key list exists. Every media
player is exported to HomeKit as a Television (never bridged), and the exporter talks only to the
`mediaPlayer` capability. Power (Active) is writable only while the power state is a reading (the
`MediaPlayerPower` state is not in `assumedFields`); otherwise it is read-only. Generic media players
are the target, not IR devices specifically. Home Assistant native keys are out of scope.

## Consequences

- A new remote role becomes a valid media key with no code change in the media-player cap.
- An exporter that wants a key asks `listKeys` first; an unavailable key is an error in the Home app
  and a log line, never a silent no-op.
- A player with no power state exposes no writable power control, by design. Adding a power state
  source is what makes power writable.
- Input identifiers in the Television are stable and never reused; names and visibility set in the
  Home app persist in `ExportDeviceSettings.television`; inputs gained later are added in place.
- Speaker and volume selector are exposed only when the device offers volume step or mute.

## Enforcement

Review and the type system: `sendKey` results are a discriminated union, and the key type is the
`RemoteKnownRole` union. No guard checks that the exporter stays off the other capabilities; review
only.
