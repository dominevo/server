# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The app the viewer downloads is about a fifth smaller: its bundle no longer carries white space

## [0.1.21] - 2026-12-29

### Changed

- Rebuilt against updated dependencies.

## [0.1.20] - 2026-12-28

### Changed

- The app can be offered in a stable and a beta build, and says which parts of the phone app it needs.

## [0.1.19] - 2026-12-25

### Added

- Files: tap a file to open it (text, growing logs, images, video, audio, PDF), share it without leaving a copy on the device, and edit a text of up to 256 KB; it needs an up-to-date viewer app, an older one keeps downloading
- Files: the hub can send part of a file, and show images, video, audio and PDF as what they are
- Files: the hub can save a text of up to 256 KB back to a machine without overwriting what somebody else changed meanwhile

### Changed

- Files: when a machine does not let the account use a file, the message says so instead of a generic failure
- Files: when replacing a file takes it away from the owner or group that could read it, the answer says who, and a refused upload says whether the owner or the permissions could not be kept

### Fixed

- Files: replacing a file on a machine by an upload keeps its owner and permissions, and is refused when neither its owner nor its group could read it any more

## [0.1.18] - 2026-12-25

### Changed

- Files: downloading a file from a machine the hub reaches itself works again; it used to wait and end with a timeout
- Files: copying or moving files from a machine the hub reaches itself to another machine starts again instead of waiting for ever
- Files: closing the page while a file is still being opened frees the connection to the machine
- While the hub is away, a terminal opened from a page that is not served by the hub reconnects, or offers Reconnect when it had not opened yet, instead of saying the page has no permission

## [0.1.17] - 2026-12-24

### Changed

- The folder icon in the files list is easier to see in the light theme

## [0.1.16] - 2026-12-24

### Changed

- Files: every row keeps its actions on a wide window (an actions column and a right click), several files upload at once with progress or by dropping them on the list, phones download and upload too, and a new folder can be created
- Net tools on a wide window keeps the machines in a list on the left with the section switch on top; Files shows two machines side by side, copies or moves a row to the other pane in one step, and docks the transfers under the panes
- Terminals: two side by side in a wide window, a list of the ones open on another device with Bring it here, text size in a menu, and Ctrl+C always interrupts while Ctrl+Shift+C or the right click copies.
- Net tools on the phone: a fixed bottom bar (Machines, Terminal, Files, Tools), a three-step first connection that asks "Is this the right machine?" before any password is sent, and plain error messages with the technical text under Details.
- Net tools: a machine can be marked as a favourite (kept on the hub, per person); a terminal left open is kept for one hour after its device goes away and is never closed for silence while a device is on it; the list of terminals open elsewhere names the device; an upload onto a name that is taken asks before replacing the file.
- Net tools: a terminal whose device vanished is noticed within a minute and held for its hour instead of looking attached for ever; an edit from a form that does not know favourites keeps the mark; uploads keep going when you change section, open the settings or resize the window, closing a machine asks before cancelling them, and an older hub that cannot replace a file or keep a favourite says so
- An upload refused because no transfer could be offered is no longer followed by a false "upload torn down" warning in the log

## [0.1.15] - 2026-12-23

### Changed

- Internal: the app's theme sizes match the viewer's full type scale; nothing changes on screen.

## [0.1.14] - 2026-12-17

### Changed

- Net tools: hosts, keys and files sit in titled cards; status shows as labelled pills and each protocol has its own colour.
- An SMB failure now names what failed (a worker that cannot start, a missing SMB library, an unreadable answer, or the server's NT status) in the log and in the refusal detail; the terminal font size no longer fails on iOS when the storage module has another export shape
- The app scrolls its screens in the kit screen scroller (host API 13), so the last rows are never hidden behind the bottom nav; it needs a viewer with host API 13

## [0.1.13] - 2026-12-15

### Changed

- Net tools in the viewer now has host tabs, a host picker, a Terminal / Files / Tools bar per host, and copy / move between hosts (needs viewer 0.1.100 or newer; older viewers keep the current page). A dropped shell re-attaches only when the hub supports sessions.

## [0.1.12] - 2026-12-14

### Changed

- The app's pages scroll under the shell's bottom bar and end with its inset, so the last row clears it (needs viewer host API 8; an older viewer is unchanged)
- A terminal shell survives a dropped connection: the hub holds it for 10 minutes and a re-attach replays its last 256 KiB; a person may hold 4 shells (3 per host)

## [0.1.11] - 2026-12-14

### Changed

- Net tools shares go through a protocol-neutral connector: new folders, deleting a folder with its contents and overwriting a file are supported over SFTP, and the connection test can name another protocol.
- Overwriting a file on a server without an atomic rename no longer risks losing it, and a node that has not been updated yet is told to update instead of failing.
- Files can be copied or moved between network shares as a background job: folders are walked, name clashes follow your policy, and a move removes the source only once the copy is proven
- Network files can now browse and transfer SMB shares: each node prepares its own SMB client (Python) and says by name when it cannot; signing, encryption and the oldest protocol version are set per share.
- A transfer asked to wait for a full node pool could stall without ever retrying when its wait ran out mid-scheduling; it now always wakes up
- The terminal now opens from the desktop viewer and from a browser on another origin

## [0.1.10] - 2026-12-13

### Changed

- Terminal: the text is smaller by default and scalable (A-/A+ or pinch, 9-20 pt, remembered on the device), and the key row now sits above the on-screen keyboard (or inside the bottom safe area when it is closed)
- Hosts: a Connections list (terminal and one row per share), a Ready/checklist status with inline fingerprint and sign-in actions, Save and connect, a Terminal switch with the SSH port, Sign-ins with Used by, and an optional sign-in removal with the host; the terminal reconnects by itself once the fingerprint is confirmed
- A file connection has one protocol field (migrated from the old kind and protocol), is added and edited in one sheet with the protocol selector on top, and keeps its start folder; each protocol has its own glyph

## [0.1.9] - 2026-12-13

### Changed

- Opening a host now shows Files, Terminal and Tools tabs; the Terminal tab runs an SSH shell with Esc, Tab, Ctrl and arrow keys on a phone, and a Check key action when the host key is the problem (needs viewer host API 5)

## [0.1.8] - 2026-12-13

### Changed

- A terminal or file transfer to a host reached from another node now runs through that node instead of being refused

## [0.1.7] - 2026-12-12

### Changed

- Net tools hosts, sign-ins and pinned keys are now private to the person who added them, reached through the new net-tools.use feature (off until granted); the port check (what it offers) is removed, and a person is held to two open terminals

## [0.1.6] - 2026-12-12

### Changed

- Interactive SSH terminal backend: the hub opens an admin-only WebSocket shell to a host it reaches itself, with idle timeout and a concurrent-shell cap
- File shares now go through one share-backend interface (SFTP is the first backend); a share without a stored protocol still reads as SFTP

## [0.1.5] - 2026-12-12

### Changed

- Rebuilt against updated dependencies.

## [0.1.4] - 2026-12-11

### Changed

- Files: tap anywhere on a row to open it, an Info action (path, size, modified, permissions, folder item count), sorting by name, size or modified at every width with folders first, and a Test button (reach, host key, sign-in) beside a host's sign-in and before saving a new host. Needs the updated server.
- New app icon in the shell, drawn for this app in the shared Dominevo style

## [0.1.3] - 2026-12-11

### Changed

- Net tools appears again as an app in the viewer shell (its app list failed to load).

## [0.1.2] - 2026-12-11

### Changed

- Net tools is now a native app in the viewer drawer: hosts, files, and keys (admin) on the Shell sections, with host-key trust, sign-ins, and browse/rename/delete; downloads and uploads on the web build.

## [0.1.1] - 2026-12-11

### Added

- Net tools: a registry of network hosts with saved sign-ins, a check of what a host offers, SSH host keys confirmed once and then pinned, and read-only SFTP browsing through a share

### Changed

- Network files can be renamed, moved inside a share, deleted, downloaded and uploaded; a host key is confirmed per port
- Net tools page in the admin UI: hosts, add host with a port check, host key confirm and changed-key stop, SFTP files (browse, download, upload, rename, move, delete), vault of known hosts and sign-ins
- A failed or abandoned upload removes its partial file and releases the connection; downloads stream to disk through the browser
