---
title: addon-provider-esphome — package notes
covers:
  - packages/addon-provider-esphome/**
---

# addon-provider-esphome — package notes

## The form of a board

A board is a container that can become one of its controls (D1216, `esphome-board-controls.ts`). A
control is a switch, light or cover of no entity category. Everything else (a `config` switch such as
a status LED, buttons, numbers, selects, events, sensors) stays a child in every form.

Each control is a form the operator can pick, and pick away from. A cover of the garage, gate or door
class takes the matching role where it has none, so it asks before it moves.

A board that has exactly one control becomes it by itself, existing boards included, when:

- the control opens no way in: not by a cover's device class, not by the role, and not by any name (its
  own, the name or room the operator gave the child, or the board's own name, given by the firmware or
  by the operator). A relay called "Gate", or on a board called "Gate", counts like a gate cover. The
  board's room is not read, and a light opens nothing;
- the board lists nothing else that makes it more than that control: a main entity this addon cannot
  show (climate, fan, lock, siren, valve, media player, camera...), an infrared or radio transmitter,
  an entity on a sub-device, or a button that opens a way in (an entry panel);
- the control is not a light on a board that also measures something, a power meter apart: that is its
  status light.

The parts that name the child and cannot be moved (its history, a dashboard card, an access grant) go
without a preview in that case. A board left out here still lists its forms.

What the last connect found is stored on the board (`config.controls`, `config.otherMainParts`) with
the MAC address it was read from (`config.macAddress`), because an absorbed control has no child row. A
board that is away answers from it; a connected one must agree with it before it declares a fold. One
connect is enough: the library lists a board whole. `config.partsRule` is the version of the rule that
read the parts (`PARTS_RULE`): a record of an older one, or without it, declares no automatic fold until
the board connected and was read again, which needs no restart. Raise it when the rule learns to see
something new. The names the operator gives are read again before each declaration, in `onProbe`, also
with the board away; the first register of an instance therefore declares none, and the one after its
probe does. A form that was applied or picked depends on none of this.

The role comes from the device row, where the core writes the one the child had when the form was picked,
not from this record, which is as old as the last connect.

| The firmware changed | A container | A board that became a control |
| --- | --- | --- |
| one more control | both are forms, a fold not applied yet is withdrawn | stays; the new one is a child and a form |
| the control is gone | the rule applies to what is left | stays, unavailable, one warn; it returns with the entity |
| the control was renamed | a new child, as before: an entity id is made from its name | followed under the same form key, when the board that answers has the stored MAC address and exactly one control of that kind and class went and one came; otherwise unavailable |
| another board answers at the address, or one that tells no MAC address | its entities are read as before | unavailable unless it lists the very same entity; nothing is driven or stored, and one warn says `mac-changed` or `mac-unknown` |

A new entity whose id is still the key of a renamed control gets a key of its own (`-2`), so two controls
never share a child.

While the entity behind a folded board is gone, going back to a container waits (D1327): no child can
be created for it. The core keeps the last forms it was told when a board lists none, so a board that
lost its only control still shows that form, and picking it is refused.

## A command lost with the connection

A command is a write with no answer. The last one for a cover position, a light or an outlet switch is kept until the board reports that entity (`esphome-unheard-commands.ts`). If the link closes first, the addon waits on the next session for the entity's first state and sends the command once more only when it is at rest and equal to what it was just before the command, within 15 s of the send.

Never repeated: any other switch (it may act like a button), a button, a number, a select, a cover stop, a service or infrared send, an entity of category `config` or `diagnostic`, and anything that opens a way in by the rule of the board's form (class, operator role, any name or room of the device or its board). A device row that cannot be read means no resend. A command refused because the board is away drops everything kept for that board, and so do an edit, a restart or a removal of its entry. Each give-up is a warning with its `reason`.

## Importing board encryption keys

An integration holds a list of boards; each row carries the board's API
encryption key (a keychain secret, D978). Instead of copying keys by hand, the
integration form has an **Import keys** button (the `importBoardKeys` custom
action, admin only). It reads each board's key from a `board-key-source`
(today: the ESPHome Builder through Home Assistant, see
[addon-provider-homeassistant](addon-provider-homeassistant.md)) and stores it
through `EspIntegrationBoards.setBoardKey`, which restarts only that board's
session.

- A board is matched to a Builder board by its name, by the first label of its
  host, or by the address the Builder knows.
- Every board gets one outcome in the summary: `imported`, `unchanged` or
  `not-imported` with a reason.
- A failed read never writes, so a key a board already has is never cleared
  (D49). The key is never logged or returned.

| Reason | Meaning |
| --- | --- |
| `no-source` | no Home Assistant broker offers keys |
| `no-match` | the Builder has no board with this name, host or address |
| `ambiguous` | two Builder boards match; rename one |
| `store-failed` | the key was read but saving the row failed |
| `not-admin` | the Home Assistant token is not an administrator |
| `no-builder` | no ESPHome Builder add-on is announced in Home Assistant |
| `no-ingress-url` | the add-on exposes no ingress, or the broker has no address (supervisor token) |
| `unreachable` | Home Assistant or the Builder did not answer |
| `unknown-board` | the Builder no longer has that configuration |
| `no-encryption-key` | the board's YAML has no `api: encryption: key:` |
| `unreadable-config` | the Builder answered something that is not a config |

Why not read the Builder's own port: [D1001](../decisions/adr-1001-esphome-board-keys-are-read-through-ha-ingress-never-a-lan-port.md).

## A rotated key: one bounded re-import

When a board rejects its key (`encryption-key-invalid`, a permanent failure:
no reconnect is scheduled), the registry reports it through
`onPermanentFailure` and `EspKeyRotation` runs the same import for that one
board, once. The bound is in memory: a board fetches at most once between two
successful connects, so a read that fails, returns the same key, or returns a
key the board rejects again leads to no further fetch. There is no polling and
no timer. A failed read writes nothing (D49). The lines are logged under
`key-rotation`, tagged with the board's container device id. A process restart
clears the bound, so a still-rejected board fetches once more after a restart.
