---
id: D1160
title: A doorbell press is one call per camera, and the hub decides per recipient whether it is a call
status: accepted
date: 2026-12-11
supersedes:
applies-to:
  - packages/system/src/builtins/personal-devices/call/**
  - packages/types/src/capabilities/doorbell-call.cap.ts
  - packages/system/src/builtins/device-manager/doorbell-call-config-schema.ts
---

## Context

A doorbell press reached a phone only as an ordinary notification: silent
under a focus mode, easy to miss, and nothing stopped it on the other phones
once somebody had opened the door. The operator wants the phone to RING, as a
system call, and to open the camera when answered.

A system call is another class of push than an alert. It goes to a second
token of the phone (the call token), carries no visible alert, wakes the app's
process, and the operating system requires the app to show a call for EVERY
one it receives: an app that receives a call push and shows nothing stops
getting them. So the phone cannot look at a call push and decide to show a
banner instead. The first sketch had the phone choose between "ring" and
"notify" from a preference; that cannot work, the choice has to be made before
the push leaves.

The hub does not talk to the push service. It posts a sealed payload to the
public relay, which holds the phone's tokens and owns the transport headers.
That relay accepts alert pushes only today.

## Decision

**Who is reached is a per-device list on the device that has the `doorbell`
capability, and each entry carries a mode.** The capability `doorbell-call`
(wrapper, bound wherever `doorbell` is) owns the list; its form is derived
(D14) and it is stored in the providing addon's per-device store (D865) as
`{ cameraId, entries: [{ recipient, mode }] }`. A recipient is `user:<userId>`
(every personal device of that user) or `device:<id>` (one personal device).
The mode is `call`, `notification` or `both`, default `call`. An empty list
reaches nobody. `cameraId` is the camera an answered call opens — the device
itself, or the camera it is a child of — resolved when the list is saved, so
the press never waits on a read (D49).

**The hub decides, per phone, before sending.** `call`: a call push, nothing
else. `notification`: no call push; the ordinary notification through the one
existing path (`PersonalPushService.send`), with the camera's live page as a
`live` attachment when something offers one. `both`: both. Two entries that
reach one phone are merged (a phone named for a call and for a notification
gets both).

**One press is one call per camera.** The call has one id; every push of it,
to every phone, carries that id. It rings for 30 s
(`DOORBELL_CALL_RING_MS`). The call is registered in memory before anything is
awaited, so:

- a press while it rings moves its end (the same id, a later `exp`, the ring
  pushed again to the phones still ringing) and sends no second notification.
  The list is read again at that press: a phone it gained is rung into the
  same call, and a phone it now notifies is notified once;
- a phone leaves the call only when its FIRST ring could not be sent. A
  repeated ring that fails (the relay is busy) changes nothing: that phone is
  still ringing from the ring that arrived, so its answer still stops the
  others and it still gets the cancel and the missed call;
- the first answer (`personal-device-self.answerCall`) ends it, and every other
  ringing phone gets a cancel push (`rsn: answered-elsewhere`);
- a decline (`declineCall`) takes that phone out; the call ends when no phone
  is ringing;
- at the end of the 30 s every phone still ringing gets a cancel push
  (`rsn: timeout`) and an ordinary "missed call" notification;
- a call for which no phone could be rung is over at once: nothing rang, so
  nothing is missed. A call push that throws is a ring that could not be
  sent, logged per phone (`send-failed`).

Calls live in memory only. A ring is thirty seconds; a restarted addon has
nothing worth resuming. An addon that stops while a call rings sends the
phones still ringing a cancel (best effort, logged) and no missed call.

**The ring on the wire.** The call push the relay is given is
`{ e, n, f }` — no `aps`. `n` is the call id, `f` the fingerprint of the
phone's sealing key (as for alerts, so a phone with several saved servers picks
the right private key), and `e` the envelope sealed for that key, whose
plaintext is:

```json
{
  "ring": {
    "v": 1,
    "op": "ring",
    "cid": "<call id>",
    "dev": 615,
    "nam": "Front door",
    "hub": "<hub id>",
    "exp": 1800000030000
  }
}
```

`op` is `ring` or `cancel`; a cancel adds `rsn` (`answered-elsewhere` or
`timeout`). `dev` is the camera id the answered call opens, `hub` the hub's id
at the relay (the one `getPushRelayInfo` answers), `exp` the epoch
milliseconds the ring stops being live. The same `cid` again is the same call:
the phone shows no second call and adopts the later `exp`. `nam` is optional.

**The phone's side of the contract.** It registers its call token with
`registerPush({ …, voipToken })` or `updatePush({ voipToken })` (`null`
withdraws it); the hub keeps it as a keychain-backed secret and uses its
presence as "this phone can be rung". It reports the user's choice with
`answerCall` / `declineCall` `{ deviceId, installationId, callId }`, which
answer `{ known }` — `false` when the call is already over.

**What the relay must accept** (it lives in another repository and is not
changed here): the phone registers its call token on its relay device, and
`POST /api/v1/relay/push` takes
`{ payload: { e, n, f }, priority: 10, pushType: "voip", expiration: <epoch seconds> }`
— a payload WITHOUT `aps` when `pushType` is `voip` — and sends it to that
device's call token as a call push, on the app's call topic
(`<bundle id>.voip`), at priority 10, with the given expiry (the hub sends
`ceil(exp / 1000) + 5`). The answers stay the ones of an alert. Until then the
relay answers 400 to a call push; the hub logs
`doorbell call push dropped: relay-rejected-payload` and the call ends.

**A platform without a transport is a typed seam, not a silent skip.**
`CallTransports` maps a platform to how its call push leaves the hub. Only
`ios` is wired. A phone on a platform with no entry is refused with
`no-transport`, by name.

## Consequences

- `notification` and `both` entries work today; a `call` entry rings nobody
  until the relay takes call pushes and the app registers a call token. Each
  such press is logged with its reason, per phone.
- A `call` entry whose ring cannot be sent gets nothing: there is no silent
  fall back to a notification, because that would be the phone-side downgrade
  under another name. An operator who wants a safety net picks `both`.
  The form does not leave this silent: `getOptions` marks each recipient
  `canBeCalled` (a phone with a call token and a transport, or a user with one
  such phone; absent when the read failed, D393), and the section names above
  the list the recipients a call would not ring. The question is answered
  where the send answers it (`CallPushSender.canRing`).
- Nothing on the hub makes a live page URL for a notification yet (only the
  admin test push supplies one). The notification of a press therefore goes
  without the live attachment and says so in the log; the producer plugs into
  one port (`liveUrl`) of `DoorbellCallService`.
- The texts of the press and missed-call notifications are in the addon's
  catalog (`call.*`, namespace `provider-personal-devices`) and are sent in
  the hub's default language (`system.info`), read per notification. A
  language that cannot be read is English and never holds a notification.
  There is no per-recipient language yet.
- The list names users and personal devices by id. A removed phone or user
  leaves an entry that reaches nobody; it is logged at each press
  (`it reaches no phone`) and shown in the form as the stored id.
- The setting is offered only where a camera stands behind the doorbell; a
  button with no camera parent answers `supported: false` and shows no form.

## Enforcement

Specs: `doorbell-call-service.spec.ts` (one per mode, the same-call restart,
a failed repeat ring, a changed list, a push that throws, the stop, cancel on
answer and on timeout, decline, the empty list, a phone with no call token, a
relay refusal), `doorbell-call-wiring.spec.ts` (the ownership gate in front of
answer and decline, the press subscription, the camera behind a doorbell),
`doorbell-call-provider.spec.ts`,
`relay-client.spec.ts` (`sendCall`), `personal-push-service.spec.ts` (the call
token) and `doorbell-call-config-schema.spec.ts`. Guards that already cover
the area: `check-secret-fields-declared` (the call token is a declared
secret), `check-registered-caps-declared`, `check-device-settings-standard`.
The relay contract is review only: nothing in this repository can check
another repository's validator.
