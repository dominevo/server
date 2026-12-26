# Media Conversion

Plays the films of the media library on phones and browsers that cannot take the file as it is.

The picture is copied bit for bit into a stream the player understands; the sound is copied, or
converted when it alone is the problem. The conversion follows the player, keeps about three minutes
on the disk, and leaves nothing when the film ends. The file of the film is only read.

A film whose picture must be converted (for example MPEG-2) is not played by this version.

Two films are converted at once, unless the settings say otherwise. When conversions slow the
detection of the cameras on the same machine down, new ones wait, and the newest is stopped if that
is not enough.

<!-- readme:generated:start (derived from the manifest; edit outside this block) -->

Package `@dominevo/addon-media-transcode` on npm.

## What it provides

- **Media Conversion** (`media-transcode`): Plays the films of the media library on phones and browsers that cannot take the file as it is: it repackages them while they play, copies the picture and converts only the sound when needed. Category: system.
  - Capabilities: `media-transcode`.

## Requirements

- Placement: hub-only.
- A Dominevo hub. An agent is used only where the placement above allows it.

## Documentation

- [docs/architecture/media-conversion.md](https://github.com/dominevo/server/blob/main/docs/architecture/media-conversion.md)

See [CHANGELOG.md](./CHANGELOG.md) for what changed in each version.

<!-- readme:generated:end -->
