---
id: D1338
title: On a phone's own methods, proven ownership of the phone is the owner's reach of it
status: accepted
date: 2026-12-30
supersedes:
applies-to:
  - packages/system/src/auth/own-phone-reach.ts
  - packages/system/src/auth/authorize.ts
  - packages/system/src/auth/scope-access.ts
---

## Context

A person's grants name cameras (D1130). Their phone is a device too, and the methods its app
and extensions call about it (`personal-device-self`, `personal-device-app`) name it. No grant
item covers a phone, so a person who is granted only some cameras was refused push setup,
reports and call answers for their own phone, while the registration, which names no device,
passed: the phone looked set up and was never rung.

## Decision

On a method of those two capabilities, when the call names at least one device and the
ownership mirror gives every named device to the caller, those devices need no grant item. The
role and feature check is unchanged. Any other device the input names (`cameraId`,
`cameraDeviceId`, `notification.deviceId`) still needs its grant and still passes the ownership
gate. An unknown owner, a device without an owner, another person's device, a missing subject
id or lookup, any other capability and a share-link view are decided as before. A device
credential gets the same answer through its owner's verdict, and the provider keeps cutting its
calls to the device it is bound to.

The walkie-talkie methods of `personal-device-self` are not part of this. They list and reach the
other phones of the home, so the grant rules decide them as before.

The proof is computed inside `authorize` and handed to the grants matcher as its own parameter.
`deviceReachProven` is not reused: it is another subject's verdict on every named device and
skips the ownership gate, which is more than this proof says.

## Consequences

A new input field of those capabilities that names a device must be added to
`OTHER_DEVICE_FIELDS`; `target.deviceId`, the walkie-talkie target, is outside this rule. The
generated device selectors do not carry these fields. A new walkie-talkie method must be added to
`WALKIE_METHODS`.

## Enforcement

`packages/system/src/auth/__tests__/own-phone-reach.spec.ts` (allowed and refused cases, and a
walk of both capabilities' input schemas that fails on an undecided device field) and
`server/backend/src/api/trpc/__tests__/own-phone-reach.spec.ts` (session and device credential
through the real procedure).
