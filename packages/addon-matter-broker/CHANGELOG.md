# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.28] - 2027-01-01

### Fixed

- A sensor that has not been read yet has no value instead of 0, so a restart no longer leaves a false 0 in its history.

## [0.1.27] - 2026-12-30

### Changed

- When a node goes back to a container, the settings taken from its child return to the child
- Needs server 0.1.256 or later, the first one with the change of form it offers

### Fixed

- The change of a device's form now passes on the confirmation of its preview; a hub that asks for it refuses an older version of this addon and says to update it
- Settings made while a device had one form go with that form when it changes, and never apply to the next one; the preview lists them

## [0.1.26] - 2026-12-28

### Fixed

- A value that breaks, is refused or ends late no longer keeps the values after it from being updated

## [0.1.25] - 2026-12-28

### Changed

- A value read again at a restart or a reconnection keeps its change time: a lock or contact already open for hours is no longer reported as just opened
- A lock, contact or other sensor that changed while its connection was lost, or while the addon or the hub restarted, is reported when it is back, once
- After a restart a lock, contact, cover, valve or other sensor shows its last known state until the device answers, and a change made over several restarts is still reported

## [0.1.24] - 2026-12-28

### Changed

- A lock says when its bolt did not go fully home

## [0.1.23] - 2026-12-28

### Changed

- Lock users can be given a name in Dominevo, typed or taken from a household account; it is used everywhere the lock names who operated it, and nothing is written to the lock.
- The lock's user table is read by itself when it was never read or when the lock names a user Dominevo does not know, at most once a day after a read that did not help.
- The name given to a lock user is forgotten when somebody else takes that place, even if the lock reports it late

## [0.1.22] - 2026-12-27

### Fixed

- A lock that is already locked no longer stays on "locking" after a lock command, nor one already unlocked on "unlocking"

## [0.1.21] - 2026-12-24

### Changed

- Reading a Matter attribute no longer reports it as missing when it has not changed since the last report; an explicit single-attribute read now asks the device for the whole cluster (the subscription refresh stays filtered).

## [0.1.20] - 2026-12-22

### Fixed

- A lock that merged with its Matter container works again after a hub restart; it was left without controls until now

## [0.1.19] - 2026-12-20

### Changed

- A Matter node that exposes a single lock can now be folded into that lock (applied per device by the operator); the lock keeps its settings.

## [0.1.18] - 2026-12-16

### Changed

- A Matter device that reconnects while the hub is still starting is shown online at once, instead of after the next 5-minute check

## [0.1.17] - 2026-12-15

### Changed

- A Matter lock whose bolt did not fully engage now reads as unlocked instead of jammed; a jam is reported only from the lock's own jam alarm or door-jammed signal and clears on the next locked or unlocked report. Door jammed, forced-open and ajar changes now fire one event each.
- Matter locks report who locked or unlocked (user slot, name read once from the lock, method) and apply a report's events before its attributes
- Matter locks with a user table: list, create, rename, enable, delete users and set or clear their PIN and other credentials from Dominevo

## [0.1.16] - 2026-12-15

### Changed

- Adding a Matter device after a restart no longer fails with 'Node ID N is already commissioned': new devices now get a random node id, and the rare clash is reported as a node id conflict instead of 'already paired to another fabric'.

## [0.1.15] - 2026-12-14

### Changed

- Matter locks now show their firmware, serial and hardware version and offer the lock settings the lock reports (wrong-code limit, code-disable time, operating mode, auto-relock, sound volume, one-touch locking); battery voltage is reported.
- A Matter node's diagnostics now say why they are empty (battery node not read, offline, or the last read error)
- An administrator can read one attribute of a commissioned Matter node (endpoint, cluster, attribute) straight off the device; a read that cannot answer says why (node offline, unknown cluster or attribute).
- A Matter lock's operating mode can now be set to Normal or Passage from its settings, when the lock reports it supported; modes that cut off remote control are never set from Dominevo.

## [0.1.14] - 2026-12-06

### Changed

- The addon page now sits in the Connections sidebar group

## [0.1.13] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.12] - 2026-12-02

### Removed

- The device-mesh capability is removed; the broker's own network page is the only mesh view.

## [0.1.11] - 2026-12-02

### Changed

- Rebuilt against updated dependencies.

## [0.1.10] - 2026-12-01

### Added

- Added a Matter network page: topology, nodes, scan and node removal

## [0.1.9] - 2026-12-01

### Changed

- Each Matter node now reports its network link: Wi-Fi signal, or Thread link quality and the router it hangs off

## [0.1.8] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.7] - 2026-11-30

### Fixed

- Matter locks no longer go deaf after a failed connection: redials back off up to 15 minutes, the subscription asks for a ten-minute report ceiling, a handshake in progress is never restarted, a known node skips the full read at boot, and 64-bit attribute values no longer break report handling.

## [0.1.6] - 2026-11-30

### Fixed

- A restart no longer re-adopts commissioned Matter devices and overwrites their names

## [0.1.5] - 2026-11-30

### Fixed

- A Matter node removed while it waits to be subscribed is no longer contacted, and removing a fabric logs every device it could not leave.

## [0.1.4] - 2026-11-29

### Changed

- Matter: presence stays unknown until a device's first contact, boot attempts are staggered, shutdown closes sessions, resync re-interviews the node, and removing a fabric leaves it on every node first

## [0.1.3] - 2026-11-29

### Changed

- Adding a Matter device is one flow: it shows the real steps, adopts the node automatically with its name and entities after the interview, and failures name the reason; ghost peers are ignored, the controller starts once per boot and nodes boot as unknown instead of offline

## [0.1.2] - 2026-11-29

### Changed

- Matter nodes report what the mesh supports and can be removed from the mesh view; joining stays in the commission flow

## [0.1.1] - 2026-11-28

### Changed

- A Matter device that stayed offline for a while is now really redialled on each retry, instead of the retry failing at once.

## [0.1.0] - 2026-11-28

### Changed

- A Matter device that went offline is dialled again instead of waiting for it to announce itself, and boot opens a single session per device

## [0.2.183] - 2026-11-27

### Changed

- The mesh topology names the Thread network (name, extended PAN id, channel)

## [0.2.182] - 2026-11-27

### Changed

- Matter nodes report their network: Thread links, signal, role, power source and diagnostics; mains-powered nodes are re-read every 15 minutes, battery nodes only when asked
- Device mesh: the 15-minute refresh no longer starts a second pass while one is still running

## [0.2.181] - 2026-11-26

### Changed

- After a restart a Matter device shows its last known state instead of a default.
- A Matter lock stays 'status unknown' until its first lock reading arrives, and is re-read until one does, instead of being presented as online and unlocked.
- A Matter node that dropped offline is now re-subscribed every 15 to 60 seconds, and keeps retrying every minute until the device answers, instead of waiting up to an hour on the library's silent retry.
- Matter library messages (connection and session problems) now appear in the addon log instead of being lost.

## [0.2.180] - 2026-11-26

### Changed

- A Matter lock with the Unbolting feature now offers Open (unlock only unbolts, Open unlatches), and a battery reported on a separate power-source endpoint shows on the lock instead of as a 'Parts' device.

## [0.2.179] - 2026-11-26

### Changed

- Matter: a commissioned lock's endpoints now report their server clusters, so its door lock and power source children appear

## [0.2.178] - 2026-11-25

### Changed

- Fixed Matter attribute subscriptions failing with 'at least one must be specified'; a second fabric that cannot bind the shared port now logs one plain line

## [0.2.177] - 2026-11-25

### Changed

- Matter devices now subscribe to their attributes again; the functions a paired device reports are read and logged.

## [0.2.176] - 2026-11-25

### Changed

- A Matter fabric no longer stays locked after a container restart; refused publishes now say why in the log.

## [0.2.175] - 2026-11-24

### Changed

- Matter commissioning failures are now logged with the reason, and a node that joined the fabric is no longer reported as failed when its first subscription fails
- A Matter fabric comes back after a restart: the stale storage pid lock no longer keeps it down

## [0.2.174] - 2026-11-22

### Changed

- Adding a Matter fabric or integration no longer asks for a restore id

## [0.2.173] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [0.2.172] - 2026-11-19

### Changed

- An instance's on/off switch is read from the hub registry row, and moved there from the record on first boot

## [0.2.171] - 2026-11-17

### Changed

- A battery on this device reports charge only; it no longer pretends to answer a camera wake
- Re-sync is now offered through the device's own resync capability

## [0.2.170] - 2026-11-17

### Changed

- Matter locks report whether a PIN is required in their state (codeRequired) instead of a device feature.

## [0.2.169] - 2026-11-14

### Changed

- Matter: door locks report lock and door state, lock operations, alarms and button presses become device events, and leak, smoke, CO, valve and air-quality devices are mapped; an unreachable node shows offline instead of its last state.

## [0.2.168] - 2026-11-12

### Changed

- A Matter thermostat turns on and off through its switch, like every other device

## [0.2.167] - 2026-11-11

### Changed

- A Matter thermostat endpoint is imported as a climate device.

## [0.2.166] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [0.2.165] - 2026-11-09

### Changed

- The connection form of an instance is served only by the one instance door; the addon-level form hook is gone

## [0.2.164] - 2026-11-08

### Changed

- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [0.2.163] - 2026-11-08

### Changed

- Rebuilt against updated dependencies.

## [0.2.162] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [0.2.161] - 2026-11-06

### Changed

- Removed the broker-select field type; every broker link is now an instance-select field on the one link primitive
- Removed the deprecated broker-named in-use helpers; a delete refused for a linked instance is the one InstanceInUseError
- Reads the instance switch through the shared isInstanceEnabled helper; behaviour unchanged

## [0.2.160] - 2026-11-06

### Changed

- Matter fabrics are served as instances next to the integrations, so the Brokers section reads them from the shared instances list
- Deleting a Matter fabric is refused while an integration still uses it, on the instances page
- A Matter fabric is referenced by id from its integration and owns nothing of it; deleting a fabric still in use is refused with the list of users

## [0.2.159] - 2026-11-05

### Changed

- The integration form is declared as the instance form (the connection form); fabrics and their stored values are unchanged.

## [0.2.158] - 2026-11-05

### Changed

- The Matter manifest declares multiple instances, as the integration already allowed.

## [0.2.157] - 2026-11-05

### Changed

- A Matter integration links to its fabric through the fabric record

## [0.2.156] - 2026-11-04

### Changed

- The integration states its role (devices, services or both) to the Integrations page

## [0.2.155] - 2026-11-04

### Changed

- Matter fabrics are listed on the instances page; their stored settings are flattened once at start-up (same ids, Thread dataset and Wi-Fi password kept).

## [0.2.154] - 2026-11-02

### Changed

- Matter window coverings declare cover-stoppable so their stop control stays exported.

## [0.2.153] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [0.2.152] - 2026-10-28

### Changed

- Device value fields are named after their quantity instead of their unit; run the quantity-field migration after updating

## [0.2.151] - 2026-10-27

### Added

- Live attribute subscriptions (resubscribe with a bounded backoff) and Door Lock state, including lock and unlock.
- An admin "Add Matter device" flow: paste a share code and see commissioning progress and named failures.

### Changed

- `threadDataset` is a secret. Settings reads return it blank, same as the Wi-Fi password.
