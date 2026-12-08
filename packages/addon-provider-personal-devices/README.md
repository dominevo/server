# Personal Devices Provider

Device-provider addon for the phones, tablets, e-readers and watches that the Dominevo app registers for its signed-in user. The app reports its position, battery and network link, and optionally its app state, steps, free storage, pressure and ambient light, as the user's own session. Nothing is polled and no extra credential is stored.

<!-- readme:generated:start (derived from the manifest; edit outside this block) -->

Package `@dominevo/addon-provider-personal-devices` on npm.

## What it provides

- **Personal devices** (`provider-personal-devices`): Phones, tablets, e-readers and watches that the Dominevo app registers as their signed-in user and reports position, battery and network for. Category: providers.
  - Capabilities: `device-provider`, `personal-device-app`, `device-removal-hook`.

## Requirements

- Placement: hub-only.
- A Dominevo hub. An agent is used only where the placement above allows it.

## Documentation

- [docs/architecture/device-model.md](https://github.com/dominevo/server/blob/main/docs/architecture/device-model.md)

See [CHANGELOG.md](./CHANGELOG.md) for what changed in each version.

<!-- readme:generated:end -->

A user's own devices are matched by the user who registered them. If an administrator later reassigns a device to someone else, the new owner can still report for it and unregister it, but it does not appear in that user's device list.
