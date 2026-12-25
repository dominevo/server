---
title: addon-provider-zigbee-z2m — package notes
covers:
  - packages/addon-provider-zigbee-z2m/**
---

# addon-provider-zigbee-z2m — package notes

Connects to an EXISTING Zigbee2MQTT server and lets Dominevo see and operate its devices. It is
independent of `provider-mqtt-ha`: it does not read the MQTT broker, migrates nothing from it and
does not look for duplicates (an operator removes devices an earlier import left behind).

## Connection

One integration instance per server: `host`, `port` (default 8080), `tls` and an optional `token`
(the frontend `auth_token`, a `password` field kept in the keychain, never logged: it rides in the
socket URL's query string and logs name only `host:port`). The transport is the frontend WebSocket
`ws[s]://host:port/api`; every frame is `{ topic, payload }` and is Zod-parsed at the boundary.

- A dropped socket reconnects with a doubling, capped backoff. A close with code 4401 means the
  token was refused: the instance reports `auth-rejected` and does not retry until it is edited.
- Connection state reaches the operator through the standard session alert
  (`IntegrationSessionReporter`) and through each device's `device-status`.
- A table or state frame that does not parse changes nothing (D49).

## Devices

One Dominevo device per Zigbee device, keyed by `ieee_address`; the `friendly_name` is the label and
can change: a command goes to `<friendly_name>/set` resolved at the moment of the call. The Gateway
(the server itself) is adopted as a sibling, never as the parent.

The mapping is by standard expose name and unit, never by model:

| Exposes | Device type | Caps |
| --- | --- | --- |
| `climate` | Climate | `climate-control` |
| `light` | Light | `switch`, `brightness`, `color` (colour temperature) |
| `cover` | Cover | `cover` |
| `lock` | Lock | `lock-control` |
| `switch` | Switch | `switch` |
| readings, binary alarms | Sensor | temperature, humidity, pressure, ambient light, air quality, contact, motion, flood, smoke, vibration, tamper |
| `action` enum | EventEmitter | `event-emitter` |
| any other writable, non-diagnostic enum (`operation_mode`, `power_on_behavior`, …) | Control (SelectControl), a child of the device | `control` (kind select) |

Power, energy, voltage and current fold into `power-meter`; CO2, VOC, PM2.5, PM10 and AQI into
`air-quality-sensor`; `battery` is the `battery` cap. A device with several readings is one device.
Read-only and diagnostic exposes (link quality, …) feed nothing. A stored plan written before select children existed is re-planned on the next listing and the children spawn then; a child whose enum later vanishes is not pruned (one listing is not a confirmed shrink, D49), and `fan` is not mapped yet.
State is pushed by the server; nothing is polled (D224). The first state a device sends after the
socket opens is the server's replay, so its `action` is never read as a button press.
A press the exposes never listed (a knob's `single`) is saved in the plan's `observedActions` the first time it fires, so it stays selectable after a restart; a re-plan from the exposes never drops one.

The role of an adopted device comes from its primary function when that function names one.

## Network page

The addon's own network page (`mesh-page-actions`, D1119) shows the mesh. Nodes, roles (coordinator, router, end device,
sleepy end device from the power source) and availability come from the device table the server
already pushes; links and link quality come from one `bridge/request/networkmap` (`type: raw`), which
is sent only by an explicit scan, never on its own. Zigbee2MQTT's scan queries the coordinator
and the routers and never an end device, so a battery node is not woken: it is counted as skipped,
and its links are what its parent router reports. Two callers share one scan in flight. Before any
scan `readAt` is `null` and there are no links. `network` is the Zigbee network `bridge/info` describes: its id is the
extended PAN id (hex), with channel and PAN id; the name stays `null` because Zigbee2MQTT gives none.

## Management

A saved integration's form carries buttons for the server's own management requests, all admin-only
custom actions that act on that integration:

| Button | Request | Input |
| --- | --- | --- |
| Allow new devices | `bridge/request/permit_join` | seconds, 1 to 254 (default 60); `0` closes it |
| Rename a device | `bridge/request/device/rename` | `current name -> new name` |
| Remove / Force remove | `bridge/request/device/remove` | name or IEEE address; force drops a device that does not answer; the Dominevo device is deleted with it |
| Restart Zigbee2MQTT | `bridge/request/restart` | none |

A refusal from the server reaches the button as the server's own reason. Without an `instanceId` an
action acts on the only open integration and refuses when there are several.

### Removing a device

The network page, the app and the two buttons share one removal (`z2m-remove.ts`). The network goes
first; once the server accepted, the Dominevo device is deleted with its children through the normal
device removal, and the confirmation says so before. Pairing it again makes a new device.

- A refusal deletes nothing. Where force was off, the app offers **Remove anyway**.
- If the network removal succeeded and the deletion failed, the answer says exactly that. Asking
  again (by IEEE address) deletes the Dominevo device. The server no longer lists the node, so only a
  connected server that lists some node beside its coordinator is believed: one that was reset lists
  the coordinator alone. When the removed node was the last one, delete the device from its own page.
- For a node the server does not list, only a bare IEEE address is accepted, in any case. A name, or
  the id of the Gateway or of a child device, is unknown. The coordinator is never removed.
- A node never adopted only leaves the network.
- A device the server stops listing without a request is never deleted: it goes offline, and its
  firmware child with it (D49, D865).
- Each step (asked, accepted, refused with the reason, deleted) is one log line tagged with the device.

### Firmware (OTA)

| Action | Request | Notes |
| --- | --- | --- |
| Check a device for firmware | `bridge/request/device/ota_update/check` | the answer says whether an image is available |
| Update a device firmware | `bridge/request/device/ota_update/update` | answers once the server accepted it; the server only answers the request when the update ends, so the end is logged against the device |
| `deviceUpdates` (query) | none: read from the pushed state | each device's `update` block: state, progress, remaining seconds, installed and latest version |

Progress is never polled: it is the `update` block the server publishes with a device's state, which
is also in the device's raw state. Dominevo sends only the one request; how a sleepy device is reached is the server's
business.

### Firmware as a device

A device the server can update (`supports_ota`, or an `update` block in its state) gets a child
`DeviceType.Update` device implementing `update`, `<ieee>#update`, declared by the device itself
(`getAccessoryChildren`, like the select children) and created with it on adoption. It is not an
adoption candidate: the picker lists it as a preview child of the device. A device adopted before this
gains it on its next start, once the server lists it (the flag is stored in the device's config, so a
boot before the first listing never reads as "no firmware any more", D49). Its status is the pushed
`update` block (installed and latest version, updating or scheduled as in progress); `installUpdate`
starts the over-the-air update. It is offline when the server no longer lists the device. A flat `<ieee>#update` device adopted earlier, as a sibling, is kept
as it is and no second child is declared beside it (D1145). The integration actions stay.

## Teardown

A device that is removed or unregistered (`removeDevice`) drops its subscriptions to the integration,
the state it held; the hub keeps nothing for it.
