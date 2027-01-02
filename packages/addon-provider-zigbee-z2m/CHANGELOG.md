# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The app the viewer downloads is about a fifth smaller: its bundle no longer carries white space

## [0.1.30] - 2026-12-28

### Changed

- The Zigbee app remembers which network you picked
- The app can be offered in a stable and a beta build, and says which parts of the phone app it needs.

## [0.1.29] - 2026-12-25

### Changed

- Removing a device from the Zigbee network also deletes it from Dominevo, and the confirmation says so before; a refusal offers Remove anyway in the app.
- Removing a Zigbee device never picks another one that carries its address as a name, and Try again finishes a removal the network already accepted.

### Fixed

- Remove a device never touches the Gateway or the coordinator, and its dialog says the device is deleted from Dominevo too.
- Every removal of a Zigbee device is logged with its outcome and reason, and a firmware device goes offline when its device leaves the network.

## [0.1.28] - 2026-12-23

### Changed

- Internal: the app's theme sizes match the viewer's full type scale; nothing changes on screen.

## [0.1.27] - 2026-12-17

### Changed

- The app scrolls its screens in the kit screen scroller (host API 13), so the last rows are never hidden behind the bottom nav; it needs a viewer with host API 13

## [0.1.26] - 2026-12-14

### Changed

- The app's pages scroll under the shell's bottom bar and end with its inset, so the last row clears it (needs viewer host API 8; an older viewer is unchanged)

## [0.1.25] - 2026-12-12

### Changed

- The Zigbee2MQTT app is split into sections: devices, pairing, network

## [0.1.24] - 2026-12-11

### Changed

- A Zigbee device's firmware update device is now created with the device, as its child, instead of being a second item to adopt
- Declares the viewer plugin host API from the shared @dominevo/viewer-kit types instead of its own ambient copy (no change to the app)

## [0.1.23] - 2026-12-08

### Changed

- A device renamed in zigbee2mqtt takes the new name in Dominevo, unless you renamed it in Dominevo
- Zigbee devices report the last time they were seen

## [0.1.22] - 2026-12-07

### Changed

- The update device's updatable now means the device supports firmware updates (it was "an update is available"); use updateAvailable for "an update is available"
- The update device reports updateAvailable through the shared version predicate (equal or unknown versions are no update)

## [0.1.21] - 2026-12-06

### Changed

- A button press the device never declared (e.g. a knob's single press) becomes selectable after it fires once, and stays after a restart

## [0.1.20] - 2026-12-06

### Changed

- Zigbee2MQTT knobs and buttons whose action list is split across several entries now offer every press and rotation as an event
- A Zigbee2MQTT device with a writable option setting (a rotary knob's operation mode) now shows it as a select element inside the device, and existing devices pick it up without being adopted again

## [0.1.19] - 2026-12-06

### Changed

- Node table columns declare their phone role and sort ties by name then node key

## [0.1.18] - 2026-12-06

### Changed

- The Zigbee app's section title, network name, channel and PAN now sit in a toolbar at the top of the page, under the shell bar that names the app.

## [0.1.17] - 2026-12-06

### Changed

- The addon page now sits in the Connections sidebar group

## [0.1.16] - 2026-12-05

### Changed

- Rename a device from the app or the web page, with the Home Assistant rename as an option; the app lists the devices that just joined as cards you can name, and shows state, controls and events in a device sheet.

## [0.1.15] - 2026-12-05

### Changed

- The Zigbee app lists devices with search, filters (type, state, vendor) and sorting by name, link quality or last read, with device pictures
- The Zigbee network app and the addon use the official Zigbee2MQTT logo.

## [0.1.14] - 2026-12-05

### Changed

- The Zigbee network app has a fixed place in the viewer's apps drawer, after the other device apps.

## [0.1.13] - 2026-12-04

### Added

- The Zigbee network is now an app in the viewer shell (admins): scan, permit join, node list and node details with removal, the same as the admin page

## [0.1.12] - 2026-12-04

### Changed

- A button press fires its automation once: a repeated identical button event within 150 ms is ignored, and the device no longer subscribes twice. Dimmer and rotary streams are unaffected.

## [0.1.11] - 2026-12-03

### Changed

- The media and action routes the viewer app uses are declared viewer, so non-admin viewer accounts keep live view, clips and notifications.

## [0.1.10] - 2026-12-02

### Changed

- The Zigbee page shows per-node join progress (announced, interviewing, ready, failed, left) during a permit-join window

### Removed

- The device-mesh capability and the join-progress event are removed; the addon's own network page is the only mesh view.

## [0.1.9] - 2026-12-02

### Changed

- Rebuilt against updated dependencies.

## [0.1.8] - 2026-12-01

### Added

- Added a Zigbee network page: topology, nodes, permit join, background scan and node removal

## [0.1.7] - 2026-12-01

### Changed

- Each Zigbee device now reports its network link: link quality and the router or coordinator it hangs off

## [0.1.6] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.5] - 2026-11-30

### Changed

- The settings schemas carry catalog keys, so the forms show in Italian

## [0.1.4] - 2026-11-29

### Changed

- A Zigbee mesh Scan no longer fails after 60 seconds on a large network.

## [0.1.3] - 2026-11-29

### Changed

- Zigbee mesh nodes now report their vendor, model, firmware, last seen, link quality and a cached product picture, and any node (adopted or not) can be inspected in detail
- Device pictures are size-capped while downloading and leftover partial downloads are cleaned at start.

## [0.1.2] - 2026-11-29

### Changed

- The Zigbee2MQTT integration shows an icon on the Integrations page
- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.
- Zigbee2MQTT: open the network to new devices (optionally through a router, with an install code), remove nodes with force and block, re-interview, configure, bind/unbind, backup and health check; join progress is reported; the last network map survives a restart

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-provider-zigbee-z2m, restarting at version 0.1.0.

## [0.1.1] - 2026-11-27

### Added

- Initial release.

### Changed

- New Zigbee2MQTT integration: connect to an existing Zigbee2MQTT server and see and operate its devices (lights, switches, covers, locks, climate, sensors and buttons)
- The Zigbee network is readable as a device mesh: nodes, roles and link quality from the server's own network map, scanned only when you ask and never waking a battery device.
- A Zigbee2MQTT integration can allow new devices for a set time, rename or remove a device (with a force option) and restart the server, from its settings.
- A Zigbee2MQTT integration can check a device for a firmware update and start it, and shows each device's firmware progress as the server reports it.
- The Zigbee network is described to the mesh view (id, channel, PAN id), each device that can be updated offers a firmware Update device, and a removed device stops following the server.
