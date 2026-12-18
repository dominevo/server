---
id: D1162
title: A registered phone is a derived notification target, and the addon that holds its credential sends
status: proposed
date: 2026-12-11
supersedes:
applies-to:
  - packages/system/src/builtins/personal-devices/notify/**
---

## Context

A phone that registers for push could only be reached by the test push and the doorbell call: a
notification rule had no target for it (planning#971). Storing a target row per registration would
have needed a create on registration and a delete on removal, two writes that can disagree and leak
a target for a phone that is gone. Putting the send in the notifiers addon would have needed the
send credential outside the addon that keeps it.

## Decision

Every push registration is a `notification-output` target of the kind `dominevo-app`, computed on
every read from the registrations (no stored row). The addon that owns the credential,
`addon-provider-personal-devices`, serves both `integration-instances` and `notification-output`
for it. Writes to a derived target are refused; the kind carries the image only until the phone
shows more.

## Consequences

A registration and its target are one fact. A user's phone is reachable by `targetUsers` rules with
no setup. A second notification arrives when the phone is also another kind of target.

## Enforcement

`app-target-instances.spec.ts` (derived list, gone after unregister and removal, writes refused) and
`app-notification-output.spec.ts` (send mapping, image-only caps).
