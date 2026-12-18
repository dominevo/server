---
id: D1201
title: A media role is resolved once (override, native, own method) and the command map is its own cap
status: accepted
date: 2026-12-18
supersedes:
applies-to:
  - packages/types/src/capabilities/media-player-commands.cap.ts
  - packages/types/src/remote/media-commands.ts
  - packages/system/src/builtins/core-blocks/media-roles.ts
  - packages/system/src/builtins/core-blocks/media-commands-service.ts
  - packages/system/src/builtins/core-blocks/remote-service.ts
---

## Context

D964 stored the operator's role bindings, sources and custom buttons inside the `remote` configuration, and
D1198 added `media-player.sendKey` over the same role vocabulary. Three places then decided on their own what
a role does on a device (the key redirect, the remote's `sendCommand`, the media-command redirect), each with a
private copy of "which roles are bound". They drifted: a key the native driver covers was refused by the remote
and accepted by `sendKey`, and `remote.listCommands` listed only the overrides, so a viewer could not draw a
remote for a player whose native cap already answered every key.

## Decision

What a role does on a media player is decided in ONE resolver, `resolveMediaRole(deviceId, role)`: the operator's
override, else the native key the driver lists, else a method of the player itself, else absent. `media-player.sendKey`
and `listKeys`, `remote.sendCommand`, the media-command redirect and `turnOn`/`turnOff` all ask it; none keeps its own
copy of the bindings. The overrides, the sources, the custom buttons and the `power` style (`auto`, `toggle`,
`discrete`) belong to the `media-player-commands` cap (device store key `media-commands`), whose `describe` answers per
role how it resolves. The `remote` cap keeps only the layout link; with no template linked, `remote.getLayout`
derives a default layout from the roles that resolve. Power is a discrete pair when both `power_on` and `power_off`
resolve, else a toggle with an assumed state; the `power` setting forces the style.

## Consequences

`remote.listCommands` and the `bindings`/`sources` of the remote configuration are gone, with no migration: an
operator moves existing data by hand. A source step is checked against the resolver when the map is saved
(`unresolved-step`), because the schema cannot see native keys. Exporters read `describe`, not the remote.

## Enforcement

`media-keys-redirect.spec.ts` ("sendKey and remote.sendCommand resolve a role the same way") fails if either path
decides on its own; `media-roles.spec.ts` pins the resolution order and the power style.
