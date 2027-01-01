# Media Library

The self-hosted media stack's catalogue. It lists the series and movies on the hub's disks, from the series and movies apps (an `arr-source` each) and from plain folders, probes each file once with ffmpeg, keeps every user's place in every item, and serves the file with HTTP Range for direct play.

## Settings

- **Series source / Movies source:** the app's address and API key (the key is a password field, kept in the keychain), plus a path mapping from the app's library folder to where this hub mounts it.
- **Folders:** plain folders walked for files the apps do not know, and how often to rescan.

## Following titles

An administrator follows a series or a movie in the Catalogue section of the Media app, also before its first episode is out. The addon then keeps the title's episodes and dates up to date from the online database and says what is out and not in the library, and what comes out next. Following downloads nothing by itself; another addon may read the same list. The follow methods are for administrators, and a title hidden from the person who asks is left out of every list. A viewer whose section bar takes four sections does not show the Catalogue.

## Notifications

"Ready to watch" tells people that a followed movie, or new episodes of a followed series, arrived. Everyone has a rule of their own, off until they turn it on and choose where to send it; an administrator can add rules for everyone. Each rule is about all followed titles or chosen ones. Episodes that arrive within "Group new episodes for" are one notification. It shows the poster, then the year, runtime, genre and plot of a movie, or the list of the new episodes. The button on a series stops it for the person who taps, also for the rules for everyone; "Never tell me about" in their rule undoes it.

The older event `media-library/ready` still works in the ordinary notification rules. A person who uses both gets two notifications.

## Data plane

- `/addon/media-library/file/<itemId>` direct-plays a catalogued file (206 and 416 are real).
- `/addon/media-library/img/<itemId>/poster|fanart` serves a cover fetched from the app once and cached on disk. The API key never leaves the hub.

Both serve by item id only; no path of the client's is ever opened.

<!-- readme:generated:start (derived from the manifest; edit outside this block) -->

Package `@dominevo/addon-media-library` on npm.

## What it provides

- **Media Library** (`media-library`): The series and movies on the hub's disks as a catalogue (from the arr apps and plain folders), with per-user progress, direct play and a native Media app in the viewer. Category: system.
  - Capabilities: `media-library`, `media-cast`, `app-source`, `address-role-source`, `audit-source`, `notification-audience`, `notification-source`, `notification-answers`.
- **Media Conversion** (`media-transcode`): Plays the films of the media library on phones and browsers that cannot take the file as it is: it repackages them while they play, copies the picture and converts only the sound when needed. Category: system.
  - Capabilities: `media-transcode`.

## Requirements

- Placement: hub-only (runner group `media`).
- A Dominevo hub. An agent is used only where the placement above allows it.

## Documentation

- [docs/architecture/media-cast.md](https://github.com/dominevo/server/blob/main/docs/architecture/media-cast.md)
- [docs/architecture/media-conversion.md](https://github.com/dominevo/server/blob/main/docs/architecture/media-conversion.md)
- [docs/architecture/media-library-files.md](https://github.com/dominevo/server/blob/main/docs/architecture/media-library-files.md)
- [docs/architecture/notifications.md](https://github.com/dominevo/server/blob/main/docs/architecture/notifications.md)

See [CHANGELOG.md](./CHANGELOG.md) for what changed in each version.

<!-- readme:generated:end -->
