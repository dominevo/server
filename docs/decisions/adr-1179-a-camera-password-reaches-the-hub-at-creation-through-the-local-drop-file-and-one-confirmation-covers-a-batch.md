---
id: D1179
title: A camera password reaches the hub at creation through the local drop file; one confirmation covers a batch
status: accepted
date: 2026-12-14
supersedes:
applies-to:
  - packages/cli/src/mcp/secret-drop.ts
  - packages/cli/src/mcp/configure-secret-drop.ts
  - packages/cli/src/mcp/configure-camera-adopt.ts
  - packages/cli/src/mcp/configure-camera-probe.ts
  - packages/cli/src/mcp/configure-cameras.ts
  - packages/cli/src/mcp/configure-camera-landing.ts
  - packages/cli/src/mcp/configure-support.ts
  - packages/develop/src/mcp/api-call-policy.ts
---

## Context

Adding cameras through the assistant (planning#1206) stopped at the password:
a discovered camera that needs one was answered `needs-secret` and the
operator had to leave for the admin UI, camera by camera. D1143 opened the
local drop file for an integration instance and kept every device out: its
reason was that `deviceManager.updateConfig` is not the admin UI's device door.
That reason is about changing a device that EXISTS. At creation the admin UI
itself sends the password inside the candidate (`prefilledConfig`) to
`deviceManager.adoptDevice` / `createDevice`, and the hub's `registerDevice`
stores a declared secret as a keychain marker on that path, so no second door
is needed. Typing one password into one file per camera was the alternative
that was rejected: a batch of cameras on one account is the common case.

## Decision

A drop has a second target kind, `device-creation`, bound in memory to
(hub, provider, device type, form field) and not to a device. It is requested
with `configure_secret_request` `kind: "device-creation"` and only for a field
the provider's creation form declares secret. `configure_secret_apply` refuses
it. It is read by `configure_camera_adopt` (`secretDrops`: drop ids, never
values) and `configure_camera_probe`.

- **One confirmation per batch.** The preview lists every camera, where it
  lands, the state of each drop per field (`filled | empty | unreadable`) and
  the expected device count; it is confirmable only when every referenced drop
  is filled and each fills a camera that will be added. Several drops may
  serve one batch, each optionally scoped by `candidateIds`, under one token
  bound to those arguments.
- **The value is a local inside `execute`.** It is merged into the candidate's
  `prefilledConfig` as the admin UI does and sent in the body of the one write;
  it is in no result, no audit record and no error text. A write that carried a
  secret answers with the hub's code and status and a fixed sentence, never the
  hub's own message (as D1143). The drops are destroyed after the batch,
  succeeded or not.
- **TLS.** A creation drop is refused, and destroyed, when the hub address is
  not `https:`.
- **The probe is a narrower guarantee than D1143.** `testCreationField` reports
  a failure as free text ("login failed ..."). Showing only a fixed sentence
  makes the probe useless for diagnosis, so `configure_camera_probe` returns
  the provider's text with every literal occurrence of each drop value removed
  in three forms (as typed, URI-encoded, base64) and cut to 300 characters. A
  provider that transforms the value another way (a digest, a header
  `user:password` encoded as one string) is not caught: the guarantee is a
  literal scrub, not the absence of the value from the provider's words. A
  thrown hub error is code and status only. The probe does not consume the
  drop, so the same drop serves the adopt that follows.
- **The count is read, not assumed.** The tool reads the provider's device ids
  before and after the batch and answers `created` (devices the hub gained; a
  multi-lens camera is a container plus one device per lens, D1176) and
  `countMismatch` when fewer appeared than were acknowledged.
- **An existing device's secret stays admin-UI only**, for D1143's reason.
- A stream probe of an existing device (`probeStreams`) is the same tool with a
  `deviceId`; its rows carry no URL.

**A drop goes only to an address the operator saw (binding to the host).** A
drop is bound to the provider and field, and the address it is sent to is
bound too: a scanned candidate keeps the values the scan gave it, so `params`
may set ONLY an allow-list of cosmetic or identity keys: name or displayName,
username or user, channel (channelId, channelNum), `enabled`, and a poll* or
interval* cadence that names no address (url, host, port, path, endpoint,
server). There is no enable* prefix: a switch can turn on a cloud or relay path.
Transport security (https, tls, ssl, allowSelfSigned, verify*, transport) is
never settable. Every other key is
refused, whether or not the scan prefilled it or the form has it: a denylist of
routing names (host, port, uid, region, a callback, a base path) rots with every
provider, and an allow-list does not. The refusal names the keys and sends the
operator to a manual add, where the address is confirmed. One predicate,
`isCandidateSettableParam`, serves the probe and adopt. The adopt preview and a candidate probe's answer carry `sendsTo`, the
effective non-secret config the password goes with. A manual camera has
no scanned address, so the operator confirms the one that is typed: the adopt
preview shows the non-secret `params` values and the manual `config`, and a
probe of a manual camera that carries a drop is gated the same way (preview
with the address and the drop state, then `confirm_token`). A probe of a
scanned candidate, or one with no drop, stays ungated. The probe scrub also
covers the form-encoded, `~`/`%7E`, any-case and mixed-case hex, JSON (`\/`,
`\uXXXX`), named and numeric HTML-entity and reserved-character forms. A batch that stops midway names the cameras it had
already adopted next to the error. TLS is judged on the parsed protocol.

## Consequences

`deviceManager.testCreationField` and `deviceManager.probeStreams` are owned by
`configure_camera_probe` in the API policy table, so the generic caller refuses
them and names the tool. Every adopt now reads the provider's device list twice
more. A password never goes in `params`: a secret key there is refused by name,
without its value. A discovery hint that a candidate is multi-lens is a
provider matter and not decided here.

## Enforcement

`packages/cli/src/__tests__/configure-camera-adopt-drops.spec.ts`: the hub
echoes the value in the adopt answer and in a thrown error, and it appears only
in the body of the write (result, preview, audit, every other call); one token
for three candidates and its invalidation; drop states and destruction;
scoped drops; the count and its mismatch; a secret `params` key refused; a
param that replaces a scanned address refused; the adopted-before-failure note;
every referenced drop consumed.
`configure-camera-probe.spec.ts`: the scrub in every form, a candidate whose
address is overridden refused, a manual probe with a drop only previewed, the 300 cap, code
and status only for a thrown error, no probe field, the stream rows, the admin
tier. `configure-secret-drop.spec.ts`: the creation request, the refusal on a
non-secret field, `configure_secret_apply` refusing it, the `http:` refusal.
`scripts/check-api-catalogue-classified.ts` for the policy entries.
