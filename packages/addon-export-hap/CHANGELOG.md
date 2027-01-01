# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.24] - 2027-01-01

### Changed

- A device whose capabilities are bound after HomeKit starts is no longer a warning at every start: it is a warning only if it is still not attached two minutes later, and its late attach is said

## [0.1.23] - 2026-12-30

### Changed

- A HomeKit clip that is not there is told apart from one that cannot be read now

## [0.1.22] - 2026-12-30

### Fixed

- When a device goes back to a container, only the exposures it had taken from its child return to the child

## [0.1.21] - 2026-12-30

### Changed

- Talking from the Home app no longer ends when somebody else tries to talk through the same camera

### Fixed

- Talking from the Home app starts over by itself when the camera no longer takes the voice
- A camera that cannot play the sound of a talker is asked again ever more rarely, up to once a minute, and the log says it once

## [0.1.20] - 2026-12-26

### Changed

- Recorded clips and their previews ask for the camera's access. Update the server first.

## [0.1.19] - 2026-12-26

### Changed

- An arm outside the mode's schedule is refused in the Home app instead of staying on arming
- After an arm the alarm refused, also for an open device, the Home app goes back to the mode the alarm is really in

## [0.1.18] - 2026-12-24

### Changed

- With the network interface left blank, HomeKit accessories are announced only on the network of the hub's internal address when that network is certain, instead of on every network. If your home hub (Apple TV or HomePod) is on another network, its accessories stop responding after this update: enter that network interface, or :: for every network, to restore it
- A HomeKit accessory that could not be published is tried again by itself, and the export status says so
- The log line about a television control written by HomeKit no longer appears when the television reports its own state
- A HomeKit camera of a bridge that is switched off or restarted while the camera is being rebuilt is no longer announced a second time
- Devices behind a HomeKit bridge keep the identity Apple Home knows when the hub or a bridge restarts; before, every restart gave all but the first a new one
- A HomeKit device or action that cannot be published after a rename or a settings change is shown in the status of its bridge and tried again by itself; other bridges are no longer marked as failed

## [0.1.17] - 2026-12-24

### Changed

- A hub restart no longer republishes a HomeKit accessory two or three times: it is published once, when it has what it had before, and every republish logs which part changed

## [0.1.16] - 2026-12-20

### Changed

- A television is published to Home once at start, with its inputs and speaker, instead of a short-lived empty version first.

## [0.1.15] - 2026-12-20

### Changed

- HomeKit televisions now publish their input order and input device types, so the Home app shows the input list; paired TVs rebuild once to pick it up

## [0.1.14] - 2026-12-19

### Changed

- An exported TV shows its input picker in the Home control view: the Television service is the accessory's primary service.

## [0.1.13] - 2026-12-19

### Changed

- HomeKit Television: the power switch is offered from the player's resolved keys and the accessory is rebuilt, at most once a minute, when power becomes available; every declared source (channels as tuner inputs, apps and inputs) is offered as a TV input
- HomeKit live and recording streams now identify themselves to the broker

## [0.1.12] - 2026-12-18

### Changed

- HomeKit receives every source of a TV (channels, apps and inputs), typed by its kind

## [0.1.11] - 2026-12-18

### Changed

- A HomeKit television without a power reading no longer claims to be on; it shows off until a state (reported or the remote's own) arrives
- A media player has one set of sources: each is a channel, an app or an input; how it is reached stays inside the remote, and old-shape stored sources are listed as refused until re-entered

## [0.1.10] - 2026-12-17

### Changed

- A media player is now exported to HomeKit as a Television, with a remote, inputs, volume and power as far as the player offers them
- HomeKit exposure can be re-pointed onto another device (the pairing of the old accessory is cleared)

## [0.1.9] - 2026-12-14

### Changed

- HomeKit exposures now report which devices they refer to, ahead of a device delete
- A HomeKit accessory no longer loses and regains a service (the doorbell button of a composed camera) at every hub restart: a feature that disappears is removed only if it is still gone two minutes later

## [0.1.8] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.7] - 2026-12-03

### Changed

- The media and action routes the viewer app uses are declared viewer, so non-admin viewer accounts keep live view, clips and notifications.

## [0.1.6] - 2026-12-02

### Changed

- HomeKit cameras published as their own accessory list their own pairing QR and setup code

## [0.1.5] - 2026-12-02

### Changed

- Turning a HomeKit export off and on again keeps the accessory paired; the pairing is wiped only by an explicit forget, and every expose, unexpose and wipe now logs who asked.
- A deleted device's HomeKit pairing is now removed with it, and Regenerate or deleting a bridge also clears the pairing of devices you turned off earlier.
- HomeKit export: a deleted device now also clears its kept pairing on disabled bridges, Regenerate forgets pairings kept for unexposed devices of any shape, and unexposeEntity/unexposeDevice take forgetPairing (recovery of a stuck pairing = Regenerate or forgetPairing)

## [0.1.4] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.3] - 2026-11-30

### Changed

- The settings schemas carry catalog keys, so the forms show in Italian

## [0.1.2] - 2026-11-29

### Changed

- HomeKit bridge dialog: one pairing QR (the bridge's, not the first camera's) and a clearly visible setup code, with a note that each camera is added separately in Home.

## [0.1.1] - 2026-11-28

### Changed

- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-export-hap, restarting at version 0.1.0.

## [1.2.212] - 2026-11-27

### Changed

- HomeKit: a camera's snapshot fetches right after a doorbell press are now logged.
- HomeKit: a camera's stream-setup writes and any HomeKit request the accessory rejects are now logged, to trace a notification long-press that opens no stream.

## [1.2.211] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.210] - 2026-11-24

### Changed

- A doorbell bound to a camera whose probe has not completed now rebuilds the HomeKit accessory, so the doorbell rings

## [1.2.209] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [1.2.208] - 2026-11-18

### Changed

- HomeKit doorbell: a doorbell added to a camera after the bridge started now turns its accessory into a doorbell without restarting the addon

## [1.2.207] - 2026-11-18

### Changed

- A lock command in flight moves only the HomeKit target; the current state stays where the device last put it.

## [1.2.206] - 2026-11-17

### Changed

- HomeKit refuses to arm or disarm a panel whose PIN requirement is unknown, as it does for one that needs a PIN.

## [1.2.205] - 2026-11-17

### Fixed

- HomeKit doorbell rings were lost after a hub restart when the doorbell came from a composed block; the accessory now rebuilds when its doorbell binding appears
- A HomeKit accessory now follows its device: a capability bound or removed, a role change or a rename rebuilds it in place (same pairing), and nothing else does

## [1.2.204] - 2026-11-17

### Changed

- A switch that only reports its state (a PoE port seen only through an API key) is not published to HomeKit as a Switch.
- A device left with nothing to export because its switch only reports says so instead of 'bound: none' (D1058)

## [1.2.203] - 2026-11-16

### Changed

- Commands from HomeKit are recorded with the paired controller that sent them.

## [1.2.202] - 2026-11-13

### Changed

- The device Export tab shows one HomeKit section and Expose switch per bridge; a change applies only to the bridge it names.

## [1.2.201] - 2026-11-13

### Changed

- A switch with the role switch-light is published to HomeKit as an on/off Lightbulb
- An outlet becomes a HomeKit Outlet, a switch-fan a Fan (on/off), and a switch-heater keeps a Switch under the heater category, on the device and as a child. The accessory stays paired, but the Home app shows the new tile as a new service: re-attach any scene or automation that used the old switch.

## [1.2.200] - 2026-11-12

### Changed

- A device can have its own HomeKit name per bridge; renaming updates the same accessory without re-pairing.

## [1.2.199] - 2026-11-11

### Changed

- HomeKit no longer has a separate heater device type; a plug-in heater is a switch with the heater role and keeps the switch tile.

## [1.2.198] - 2026-11-08

### Changed

- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [1.2.197] - 2026-11-07

### Changed

- Internal: its stored state is now read and written through the typed state API under the same storage key; nothing changes for the operator.

## [1.2.196] - 2026-11-07

### Changed

- Rebuilt against updated dependencies.

## [1.2.195] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.194] - 2026-11-05

### Changed

- HomeKit export keeps interfaceName on its node hook only; the settings form and stored values are unchanged.

## [1.2.193] - 2026-11-05

### Changed

- HomeKit export now runs several bridges: add one per household, each with its own read-only setup code and a Regenerate action that unpairs its controllers; the existing bridge keeps its pairing

## [1.2.192] - 2026-11-04

### Changed

- HomeKit export keeps its bridge identity (name, MAC, setup code, pairing folder) in a default instance, adopted unchanged from the old settings so paired controllers keep working
- HomeKit export keeps the devices and actions a bridge exposes in the bridge's own record, moved unchanged from the old settings

## [1.2.191] - 2026-11-04

### Changed

- Export calls name the export instance they address; an unknown instance is refused with export-instance-unknown

## [1.2.190] - 2026-11-03

### Changed

- The network interface is a per-node setting, and the fixed setup code is a password field kept in the keychain

## [1.2.189] - 2026-11-01

### Changed

- A heater is exported to HomeKit as a switch.

## [1.2.188] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.2.187] - 2026-10-31

### Changed

- A lock reporting door-open shows as unsecured in HomeKit.

## [1.2.186] - 2026-10-29

### Changed

- HomeKit export can now expose an Action as a momentary switch that runs it and turns itself off after a second.

## [1.2.185] - 2026-10-28

### Changed

- Device value fields are named after their quantity instead of their unit; run the quantity-field migration after updating

## [1.2.184] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.183] - 2026-10-27

### Added

- HomeKit Export: HomeKit (HAP) exporter for Dominevo devices. Publishes each exposed device as its own HomeKit accessory: cameras and doorbells with SRTP streaming, HomeKit Secure Video, motion, two-way audio, PTZ and battery; switches, lights, locks and sensors through a capability→service table.
- Provides the addon HomeKit Export.
