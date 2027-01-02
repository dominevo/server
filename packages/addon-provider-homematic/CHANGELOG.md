# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The app the viewer downloads is about a fifth smaller: its bundle no longer carries white space

## [0.1.36] - 2027-01-01

### Fixed

- A sensor that has not been read yet has no value instead of 0, so a restart no longer leaves a false 0 in its history.

## [0.1.35] - 2026-12-31

### Changed

- An unreachable device is declared as such on its fault, so the same outage is not notified a second time as the device going offline.

## [0.1.34] - 2026-12-30

### Changed

- The forms of a device come from the rule shared with the other integrations; nothing changes for a device

## [0.1.33] - 2026-12-30

### Added

- A device with one or more actuators lists each of them as a form it can take

### Changed

- Needs server 0.1.256 or later, the first one with the change of form it offers

### Fixed

- The change of a device's form now passes on the confirmation of its preview; a hub that asks for it refuses an older version of this addon and says to update it
- Settings made while a device had one form go with that form when it changes, and never apply to the next one; the preview lists them

## [0.1.32] - 2026-12-29

### Changed

- A lock, motion sensor or other part of a Homematic device keeps following the CCU when the CCU was away at the start or its connection settings changed: before, it could show an old state until the addon restarted
- After the CCU was away, a Homematic device reads online only once its values were read again; a lock, switch, cover, thermostat or motion sensor whose state could not be read, or that the CCU reports as unknown, stays not confirmed until the CCU tells it, changed or not. The same goes for its reachability and its sabotage contact
- When one interface of the CCU (radio, wired, groups) goes down, only its own devices read offline, and they stay offline until that interface is back; a silent interface no longer keeps the integration from starting with the others, and its devices appear once it answers
- A classic radio lock (HM-Sec) shows whether it is locked: before, it always read unlocked
- A temperature, humidity (a thermostat's too), brightness, power, signal or battery value that could not be read again after a lost connection reads unknown until the CCU sends it, instead of showing the old number. The same goes for whether a thermostat is heating, and a cover lost while it moved no longer reads as moving, nor as closed when its position is not known either
- An open cover whose position is read again after a lost connection, and did not change, no longer counts as opened now
- A device removed from the CCU reads offline at once, and one that is added again shows what it says now, also what it said before the CCU listed it
- A device fault stays shown while the CCU cannot say whether it is still there: before, losing the value cleared it. The faults are also read again when the connection settings changed or the CCU lists the device late

## [0.1.31] - 2026-12-28

### Changed

- A lock, cover, switch or sensor that changed while the link to the CCU was down is reported when the link is back, once
- The search of channels in a room forgives a typing mistake
- After a restart every device is confirmed online as soon as the CCU answers; a window or lock no longer counts as not answering for the alarm when it is fine
- A device the CCU cannot reach reads offline with everything on it (lock, door, sensors), and stays so when the CCU reconnects, until the CCU reaches it again; its last state and time are kept
- New CCU connection settings that do not connect show the devices offline instead of online

## [0.1.30] - 2026-12-28

### Changed

- A lock, cover, switch or sensor that changed while the addon or the hub restarted is reported when it is back, once; one that did not change keeps its time

## [0.1.29] - 2026-12-28

### Changed

- The Homematic app reopens on the room you had open, and remembers which CCU you picked
- The app can be offered in a stable and a beta build, and says which parts of the phone app it needs.

## [0.1.28] - 2026-12-25

### Changed

- Its widgets have Italian names and descriptions

## [0.1.27] - 2026-12-24

### Changed

- The heating tab shows a thermostat that is heating now in the heating colour

## [0.1.26] - 2026-12-24

### Changed

- Thermostats, radiator valves and heating groups publish the lowest and highest temperature their setpoint accepts, read from the device, so apps offer the setpoint stepper; a device already added gets them at the next start

## [0.1.25] - 2026-12-23

### Changed

- Internal: the app's theme sizes match the viewer's full type scale; nothing changes on screen.

## [0.1.24] - 2026-12-22

### Changed

- A Homematic device with exactly one actuator (a cover, switch, light, thermostat or lock) now appears as that single device instead of a container with one child; buttons and diagnostics stay under it

## [0.1.23] - 2026-12-17

### Changed

- The app scrolls its screens in the kit screen scroller (host API 13), so the last rows are never hidden behind the bottom nav; it needs a viewer with host API 13
- A low battery is no longer also raised as a device fault; the battery state reports it, so it is notified once.

## [0.1.22] - 2026-12-15

### Changed

- A Homematic lock now records its last operation (without a user: the lock does not report one)

## [0.1.21] - 2026-12-14

### Changed

- The app's pages scroll under the shell's bottom bar and end with its inset, so the last row clears it (needs viewer host API 8; an older viewer is unchanged)

## [0.1.20] - 2026-12-11

### Changed

- The CCU app now opens on Devices with four sections (Devices, Rooms, Automations, Overview); pairing is the + of Devices, heating sits inside each room, programs and links share one Automations table.

## [0.1.19] - 2026-12-11

### Changed

- The CCU device list now reports whether it was read (ok, failed with a reason, or not-read when the CCU is not connected) instead of an empty list
- The CCU device list names a failed read (with a retry) or a read that never happened, instead of showing "The CCU has no devices"
- Declares the viewer plugin host API from the shared @dominevo/viewer-kit types instead of its own ambient copy (no change to the app)

### Fixed

- Accent-coloured text now uses the AA-contrast text token, readable in the light theme

## [0.1.18] - 2026-12-08

### Changed

- Homematic: CCU system variables can be picked in the integration settings; each picked variable shows as a read-only sensor under the CCU (none by default).

## [0.1.17] - 2026-12-07

### Changed

- A CCU service message names the device from its CCU name or address instead of the raw alarm datapoint, and fault texts are translated

## [0.1.16] - 2026-12-07

### Changed

- Every CCU alarm message and every service message of a device that is not adopted now raises a fault on the CCU gateway (after 30 s) and notifies
- Homematic firmware: 0.0.0 is no firmware file, only PERFORMING_UPDATE counts as installing, a moving update is followed until it settles, and an install is refused while another runs on the CCU or the radio duty cycle is 80% or more; the update status carries updateAvailable

## [0.1.15] - 2026-12-06

### Changed

- Heating groups: channels the CCU would refuse are shown disabled with the reason, and a group no longer offers a second wall thermostat

## [0.1.14] - 2026-12-06

### Changed

- Acknowledging a CCU WatchDog alarm now works: it is acknowledged on the CCU like the WebUI does, instead of writing a read-only variable.
- Pairing lists every device waiting in the CCU inbox, and Save (or Confirm in the device list) takes a device out of it like Done in the CCU web interface; the app page scrolls above the keyboard.

## [0.1.13] - 2026-12-06

### Changed

- Device table columns declare their phone role and sort ties by name then address

## [0.1.12] - 2026-12-06

### Changed

- The addon page now sits in the Connections sidebar group

## [0.1.11] - 2026-12-05

### Changed

- In the app, a device you just paired is a card you can name (the channels follow), and a device sheet shows its state, controls and events.

## [0.1.10] - 2026-12-05

### Changed

- The Homematic app lists devices with search, filters (health, room, type, radio) and sorting, with each device type's picture fetched from your CCU

## [0.1.9] - 2026-12-04

### Changed

- The Homematic CCU is now a native app in the viewer: overview with faults and interfaces, devices (health, live values, button events, rename, delete), programs and pairing, with the CCU selector shown only when there is more than one CCU.
- The Homematic CCU viewer app now covers heating groups, direct links, rooms, key programs, channel configuration and setting any value, matching the admin page

## [0.1.8] - 2026-12-04

### Changed

- The Homematic page no longer repeats the CCU name above its tabs; the CCU picker appears only when there is more than one CCU

## [0.1.7] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.6] - 2026-12-02

### Changed

- CCU device rows and details link through the shared device page URL builder

## [0.1.5] - 2026-12-01

### Changed

- Fault wording is a phrase per fault, its Italian in the addon catalog

## [0.1.4] - 2026-11-30

### Added

- A CCU service message or WatchDog alarm can be confirmed from its notification; the CCU page and the notification button share one write.

### Changed

- The addon name and description are translated; Italian included
- The button-events and device panel sections now use their Italian translations.

## [0.1.3] - 2026-11-30

### Changed

- Homematic CCU page: acknowledge all service messages at once, and reset a WatchDog alarm from the gateway faults.
- Page text bypassing the translation call is now marked as non-translatable (units, flags, dev shells); no visible change

## [0.1.2] - 2026-11-30

### Changed

- The Homematic CCU app shows the Homematic logo in the app switcher

## [0.1.1] - 2026-11-28

### Changed

- The Homematic CCU page no longer repeats the title the shell already shows
- Renamed to Dominevo: every persisted and wire name (files, headers, cookies, topics, URL schemes, manifest key) follows the new name, with no fallback to the old ones; existing nodes are migrated by the migration tool.

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-provider-homematic, restarting at version 0.1.0.

## [1.2.218] - 2026-11-27

### Changed

- A motion detector that also reports brightness is now an Ambient monitor; a role other than the previous default is kept.

## [1.2.217] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [1.2.216] - 2026-11-26

### Changed

- Its page is now also an admin-only app in the viewer shell drawer (the same page, offered through app-source).

## [1.2.215] - 2026-11-25

### Changed

- A battery-operated Homematic device with several functional children shows its battery on the main child only; the duplicate on other children is removed on the next reconcile.

## [1.2.214] - 2026-11-25

### Changed

- A battery-operated Homematic device now shows its battery state (ok/low) and operating voltage on the device itself, not only as a separate voltage sensor.
- Devices adopted before the battery state existed gain it on the next reconcile, without re-adopting

## [1.2.213] - 2026-11-22

### Changed

- Tables fold their columns on a phone instead of scrolling sideways: each column declares what it becomes under 640 px.

## [1.2.212] - 2026-11-21

### Changed

- The CCU page counts a key-event program written by hand on the CCU (a condition on a button's PRESS_SHORT / PRESS_LONG) like a Dominevo one, and shows the Events badge as unknown when the CCU cannot be read instead of missing

## [1.2.211] - 2026-11-21

### Changed

- Homematic gateway raises faults when several HmIP devices go unreachable together and when the radio stays silent, and shows them in the Active faults view; WatchDog variables are also read with the SV prefix.

## [1.2.210] - 2026-11-21

### Changed

- Homematic CCU page: a per-device detail view (identity, live state, button-event programs, configuration, direct links, faults) opened from the Devices table or by URL, an Events column showing whether a program references each button, and an Active faults section on the Overview; the event quick actions moved from the table into the detail
- The CCU's WatchDog faults are read when the hub schedules it, every 30 s while the box answers and slower while it does not, instead of on the gateway's own timer

## [1.2.209] - 2026-11-20

### Added

- The CCU gateway and its devices declare their fault codes, so a rule can pick them

### Changed

- The Homematic CCU reports its WatchDog faults (HB-RF-ETH connection, low voltage, radio and ReGa restarts, no internet, unclean shutdown) and each device its MAINTENANCE faults (unreachable, low battery, pending configuration, duty cycle, errors) on the Fault capability

## [1.2.208] - 2026-11-19

### Changed

- Heating tab: a heating group offers only the channels the CCU accepts as members (the thermostat's control channel), not every climate channel of the device
- CCU device and heating pages show a device's CCU name after it is renamed on the CCU or named after pairing (re-read at most once a minute, on a page read; needs nodehomematic 0.9.2)

## [1.2.207] - 2026-11-18

### Changed

- Add device inside an integration lists only its own devices, with no network scan

## [1.2.206] - 2026-11-17

### Changed

- Re-sync is now offered through the device's own resync capability

## [1.2.205] - 2026-11-17

### Changed

- The CCU gateway declares its address as a device identifier.

## [1.2.204] - 2026-11-16

### Fixed

- Uses nodehomematic 0.9.1: a refused CCU login backs off instead of locking out, the session heals after a CCU reboot, and a 5xx from a booting CCU is retried.

## [1.2.203] - 2026-11-15

### Changed

- After a CCU reboot or outage the integration keeps reconnecting on its own (every 60 s, no addon restart needed), and the device refresh after a reconnect reads at most 2 CCU calls at a time, retrying while the CCU is still booting

## [1.2.202] - 2026-11-15

### Changed

- Homematic devices no longer overwrite their stored state with a placeholder at boot, so restarting the hub stops logging phantom open/closed and mode changes in the device history.

## [1.2.201] - 2026-11-14

### Changed

- Homematic thermostats report heating or idle (floor-heating relay on the HmIP-BWTH, valve level on radiator thermostats), off when switched off, and a running party shows as the party preset

## [1.2.200] - 2026-11-14

### Changed

- Homematic thermostats whose minimum setpoint is above 4.5 (e.g. HmIP-BWTH, 5.0) now show Off when switched off instead of staying on Heat at the minimum.

## [1.2.199] - 2026-11-14

### Changed

- A read-only key-event diagnosis for a Homematic device: central link, direct links, the CCU's own last update of each key, the programs using it and what Dominevo last received
- Every press of a Homematic key reaches automations: a press after the first on the same key was dropped as an unchanged value
- Deleting a CCU program removes exactly that program by id, never another program with the same name

## [1.2.198] - 2026-11-14

### Changed

- The Homematic CCU page lists programs and can run, enable, delete, or create a key-event program for an HmIP button.

## [1.2.197] - 2026-11-13

### Changed

- Enabling button events on a HomematicIP key now also creates a CCU program per device (named "Dominevo: <device> events") that uses the key, because the device sends presses only for a used key; a key shows events on only while that program covers it.

## [1.2.196] - 2026-11-13

### Changed

- CCU page: button events stay open and show saved or the error on the row; the links list can be searched; tables sit in one frame instead of a card around a table.
- CCU Devices: an adopted device's name and row menu open its Dominevo device page.
- A Homematic device's own page shows Button events — per key, whether presses reach Dominevo, its direct links, and the switch — when the device has buttons. The Buttons child keeps the same section.

## [1.2.195] - 2026-11-13

### Changed

- Homematic: needs nodehomematic 0.6; the button-press (central link) switch now always reads and writes the CCU, and a failed read shows as unknown instead of unavailable
- Homematic: a button device's page shows, per key, whether its presses reach Dominevo, which channels it switches through direct links, and a confirmed switch to turn the presses on or off; the CCU page's button dialog lists the direct links too
- CCU page: a Direct links tab lists the CCU's links with their profile, and creates, edits and deletes key → switch actuator links after a confirmation
- CCU page: rename a device on the CCU (optionally its channels to <name>:<channel>) or a single channel, each after a confirmation
- The CCU page has a Settings tab with the CCU's rooms: create, rename, delete a room and choose its channels, each after a confirmation
- A Homematic device's own page (Config tab) shows a panel with its CCU values and diagnostics (reachability, RSSI, battery, duty cycle, pending configuration, firmware update), sends a switch, a value or a key press, and opens the CCU configuration — every write asks first

## [1.2.194] - 2026-11-13

### Changed

- Homematic thermostats show the CCU's real mode (manual vs auto) instead of always auto
- Homematic climate OFF is a manual setpoint at 4.5°C. An auto schedule at 4.5°C stays auto, and only heat restores the remembered target

## [1.2.193] - 2026-11-13

### Changed

- Multi-actuator Homematic children that still use the old “container + channel address” name are renamed to the CCU channel name, or “container chN” when the CCU has no name. Stable IDs stay the same; an operator-chosen name is kept. Anything matched by display name (a HomeKit or Alexa tile name) shows the new name.
- An adopted container now picks its primary child on activation when it did not already have one.

## [1.2.192] - 2026-11-12

### Changed

- A new Homematic gateway is named "Homematic CCU3".

## [1.2.191] - 2026-11-12

### Added

- A remote or wall switch lists each button with its presses (short, long, held, released), and a press says which button it came from

### Changed

- A Homematic thermostat turns on and off through its switch, like every other device
- Event devices declare their event vocabulary; each event is listed under its native name for now

## [1.2.190] - 2026-11-11

### Changed

- Homematic thermostats are now climate devices: a radiator valve gets the radiator role, a floor-heating actuator the floor role, any other thermostat the thermostat role.

## [1.2.189] - 2026-11-11

### Changed

- Rebuilt against updated dependencies.

## [1.2.188] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [1.2.187] - 2026-11-08

### Changed

- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [1.2.186] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.185] - 2026-11-06

### Changed

- Test on a Homematic CCU integration checks the interfaces and the WebUI login, on a saved integration or an unsaved form.

## [1.2.184] - 2026-11-06

### Changed

- Switching the integration on or off now applies at once and a disabled integration stays disabled after the update

## [1.2.183] - 2026-11-05

### Changed

- Copying an integration into its record reads the leftover rows through the migration-only door and resolves their secrets in this addon

## [1.2.182] - 2026-11-04

### Changed

- Homematic CCUs are kept as typed connection records, each moved once from the old integration settings with its own connection and WebUI password
- Homematic CCU connections and the discovery of known hosts are read only from the integration record

## [1.2.181] - 2026-11-02

### Changed

- Homematic covers declare cover-stoppable so their stop control stays exported.

## [1.2.180] - 2026-11-02

### Changed

- The page no longer bundles the UI library; the admin UI provides it, so the page stays unchanged when the library changes.

## [1.2.179] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.178] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.177] - 2026-11-01

### Changed

- Rebuilt against updated dependencies.

## [1.2.176] - 2026-11-01

### Changed

- The addon page now ships a list of the library modules it bundles, so a library change the page never reaches no longer republishes it

## [1.2.175] - 2026-11-01

### Changed

- An integration deleted while its provider was down now has its orphan devices removed after two concordant reads of the integration list

## [1.2.174] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X
- Integration reconcile no longer removes devices when the integration list or settings read fails or is empty; devices are removed only on an explicit Deleted/Disabled event

## [1.2.173] - 2026-10-31

### Changed

- The CCU connection form explains why WebUI credentials are needed and prefills the username with Admin.

## [1.2.172] - 2026-10-31

### Changed

- The CCU network scan now finds a CCU that answers the probe with a JSON-RPC error, a WebUI username alone (empty password) now unlocks device names, and a missing-names warning is logged.

## [1.2.171] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.170] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.169] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.168] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.167] - 2026-10-31

### Changed

- Rebuilt against updated dependencies.

## [1.2.166] - 2026-10-31

### Changed

- New Homematic CCU page under Administration: CCU version, interface health and duty cycle, and service messages you can acknowledge.
- Homematic CCU page: a Devices tab with firmware, signal, duty cycle, low battery, unreachable, config pending and sabotage per device.
- Homematic CCU page: heating tab lists groups and thermostats and creates, edits and deletes heating groups behind a confirmation
- Homematic CCU page: pairing tab opens learn mode on BidCos-RF and HmIP-RF and lists new devices live; devices can be deleted from the CCU with a factory-reset option, each behind a confirmation
- Homematic CCU page: edit a device channel's MASTER parameters (changed values only, behind a confirmation)

## [1.2.165] - 2026-10-31

### Changed

- Uses nodehomematic 0.5.1.

## [1.2.164] - 2026-10-30

### Changed

- The Homematic CCU is found by the shared network scan, including on other subnets

## [1.2.163] - 2026-10-30

### Changed

- A Homematic CCU3 / RaspberryMatic is now added as an integration (host, interfaces, optional WebUI login) with a connection test and LAN discovery, and appears as a Gateway device with a link to its WebUI; devices are adopted beside it. Remove and re-add an existing CCU.

## [1.2.162] - 2026-10-29

### Changed

- Homematic value changes now log (debug) when accepted and when dropped, with the reason

## [1.2.161] - 2026-10-28

### Changed

- Device value fields are named after their quantity instead of their unit; run the quantity-field migration after updating

## [1.2.160] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [1.2.159] - 2026-10-27

### Added

- Homematic Provider: Homematic / HomematicIP (CCU3 / RaspberryMatic) device-provider addon for Dominevo — wraps the nodehomematic library.
- Provides the addon Homematic.
