# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.8] - 2027-01-01

### Fixed

- The change of a device's form now passes on the confirmation of its preview; a hub that asks for it refuses an older version of this addon and says to update it
- A sensor that has not been read yet has no value instead of 0, so a restart no longer leaves a false 0 in its history.

## [0.1.7] - 2026-12-24

### Changed

- The notifications section of an Unraid server whose API lacks warnings and alerts reads again: the query sent after dropping a field it lacks no longer carries an unused fragment the server refused.
- A section read that keeps failing is warned once when it starts or changes reason and logged as recovered when it answers again, instead of a warning every poll.

## [0.1.6] - 2026-12-11

### Changed

- Each Unraid server is now also a broker instance (kind unraid): other integrations can read its host, array, container, VM, UPS and notification state, start, stop and pause its containers and VMs, and follow their changes. Array start/stop and parity checks are not offered there
- Unraid broker: a state read older than the poll interval refreshes the server, and every state says when it was polled; a server that stops answering is reported as an error, the host can be followed for offline and online, and a failed action is reported with its reason
- Unraid broker: following a server's changes is on a schedule only while its Host or a UPS device is adopted. Without one, a change is reported when a state read or an action polls the server, and the log says so when the subscription is made
- Unraid broker: an action on a container or VM the server could not be asked about is refused as a failed read, not as an unknown id; the subscriptions of a server removed while the addon was down are dropped with its devices

## [0.1.5] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.4] - 2026-12-03

### Fixed

- Unraid hosts on API 4.28 read dockers, UPS and notifications again: a field the server's schema lacks is left out of the query and shown as unknown, and the schema miss is logged once per connect instead of every poll.

## [0.1.3] - 2026-12-02

### Fixed

- An Unraid host on a newer or older unraid-api (e.g. 4.28) now connects instead of staying offline: a section the API refuses shows as unknown, and a failed connect is retried with a bounded backoff.

## [0.1.2] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.1] - 2026-11-28

### Changed

- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-provider-unraid, restarting at version 0.1.0.

## [0.2.177] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [0.2.176] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [0.2.175] - 2026-11-19

### Changed

- The core now decides when an Unraid server is re-read (one shared read per server); the provider no longer runs its own poll timer.

## [0.2.174] - 2026-11-18

### Changed

- Add device inside an integration lists only its own devices, with no network scan

## [0.2.173] - 2026-11-18

### Changed

- An APC or other UPS on an Unraid server is now offered as its own device (battery, power drawn, status, runtime, load, voltages)

## [0.2.172] - 2026-11-18

### Changed

- The Unraid server is now its own Host device (WebGUI link, identifiers, CPU, temperature, array as disk); the separate Gateway device is gone and an old one is removed on restart

## [0.2.171] - 2026-11-17

### Changed

- The Unraid server declares its SMBIOS uuid, NIC MACs, flash GUID, hostname and LAN IP, and a VM its domain uuid, as device identifiers

## [0.2.170] - 2026-11-17

### Changed

- Re-sync is now offered through the device's own resync capability
- A network scan now finds Unraid servers (their GraphQL endpoint on port 80, or 443 over TLS) and offers them as an integration with host, port and scheme filled in.

## [0.2.169] - 2026-11-17

### Changed

- Every disk and Docker container of a server gets its own entity: they no longer collapse onto one because their ids share the server prefix
- VMs are read from the server with their run state; a VM list that cannot be read (VM service off) no longer affects the rest of the server
- Docker containers and VMs are proposed one by one in Add devices and adopted as their own devices, no longer created as switches under the server; a container or VM list that cannot be read removes nothing
- The server, each Docker container and each VM are adopted as workload devices: a container starts, stops, restarts (stop then start, as before), pauses and resumes, a VM also reboots and force-stops, each container and VM gets a power switch and shows its state, image, autostart and update status, and names the server as its host
- A container workload shows its memory use, which was read and not shown
- An Unraid server that stops answering now reports as down (raising the host's 'went down', then 'back online' when it answers again) and its containers and VMs read unknown, instead of all of them staying 'running' on the last poll
- Upgrading removes the per-container switch children an existing server had under it; there is no migration: delete them first if you prefer, then adopt the Docker containers and VMs again from Add devices, where each comes back as its own workload device
- An HTTP 404 from the Unraid API now says so: the connection test and the offline reason name the URL and tell you to use http on port 80 with an API key

## [0.2.168] - 2026-11-16

### Changed

- The Unraid connection can be tested from the form: a refused API key is named before the integration is created

## [0.2.167] - 2026-11-14

### Changed

- Rebuilt against updated dependencies.

## [0.2.166] - 2026-11-13

### Changed

- A stored entity whose device type was retired no longer fails to restore

## [0.2.165] - 2026-11-12

### Changed

- A new Unraid gateway is named "Unraid" plus the server hostname when it was read.

## [0.2.164] - 2026-11-12

### Changed

- Event devices declare their event vocabulary; each event is listed under its native name for now
- The notification event is listed under a readable name

## [0.2.163] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [0.2.162] - 2026-11-08

### Changed

- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [0.2.161] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [0.2.160] - 2026-11-06

### Changed

- Switching the integration on or off now applies at once and a disabled integration stays disabled after the update

## [0.2.159] - 2026-11-06

### Changed

- Its data migrations now run through the stable migration API, so an old migration keeps working after a version jump

## [0.2.158] - 2026-11-05

### Changed

- Internal: the connection form comment names the instance form; no behaviour change.

## [0.2.157] - 2026-11-05

### Changed

- Copying an integration into its record reads the leftover rows through the migration-only door and resolves their secrets in this addon

## [0.2.156] - 2026-11-04

### Changed

- Unraid servers are now typed records under their integration; the API key stays in the keychain and the legacy settings rows are moved and cleared on first start

## [0.2.155] - 2026-11-01

### Changed

- The Unraid integration shows the Unraid brand icon.
- Unraid integrations now connect to the Unraid API with the configured API key and report the array, disks, docker containers, CPU and active notifications
- Unraid integrations now connect to the Unraid API with the configured API key and report the array, disks, docker containers, CPU and active notifications (an option accepts a self-signed certificate; a failed CPU or container-stats sample reads as unknown, not 0)

## [0.2.154] - 2026-11-01

### Changed

- An integration deleted while its provider was down now has its orphan devices removed after two concordant reads of the integration list

## [0.2.153] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X
- Integration reconcile no longer removes devices when the integration list or settings read fails or is empty; devices are removed only on an explicit Deleted/Disabled event

## [0.2.152] - 2026-11-01

### Changed

- Unraid is now added as an integration: the server host and API key are the integration's settings, and the server appears as a Gateway next to its instance device instead of a Hub.
- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [0.2.151] - 2026-10-28

### Changed

- Device value fields are named after their quantity instead of their unit; run the quantity-field migration after updating

## [0.2.150] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [0.2.149] - 2026-10-27

### Added

- Unraid Provider: Unraid device-provider addon for Dominevo — one Container per Unraid instance fanning out array, disk, docker and notification entities.
- Provides the addon Unraid.
