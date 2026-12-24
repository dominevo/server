---
id: D1251
title: A linked trigger is edited from both ends, by one hook, and one side writes each automation
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/addon-admin-ui/src/components/device/customize/triggers/**
---

Amends [D1098](adr-1098-every-customize-kind-is-one-typed-spec-seen-from-both-sides.md):
the linked side of the `triggered-by` kind is no longer an entry of "Used by".

## Context

A linked trigger ([D1086](adr-1086-an-operator-linked-trigger-is-an-automation-template-instance-on-the-target.md))
is one automation: a commanded device, its action, and one to ten source
devices. D1098 gave every kind a linked side, and for this one it was a line of
"Used by" with a remove button. That was too little for the way the links are
made: an operator holding a six-key remote thinks "what does this key do", opens
the remote, and found raw action ids, no Add and no Edit. Each key had to be
wired by opening the commanded device instead.

Two ways to add the other direction were rejected:

- **A second hook for the source device.** It would copy the draft, the dialog
  and the stamp chaining, and a device that is both ends (a dimmer with keys)
  would hold two drafts over the same automations.
- **Growing the "Used by" entry.** That list plans each removal on a read taken
  at Save and has no draft of values; an editor there is the second hook under
  another name.

## Decision

A linked trigger is listed, added, edited, switched and removed on both of its
ends: "Triggered by" on the device it commands, "Controls" on each device whose
event fires it. Both sections come from the one hook `useDeviceLinks`, over one
draft, with the same dialog and the same row cells; the dialog fixes the page's
own device on its side and asks for the other. Each stored automation is written
by exactly one of the two sections: "Triggered by" when it commands the page's
device, else "Controls" (`writerSideOf`). "Used by" does not list linked
triggers.

## Consequences

- "Controls" shows on every device that can be an event source, empty or not,
  and on one that has links while it cannot be read as a source.
- An automation with several sources is one record: changing its action or
  condition from one source changes it for the others, and the dialog says so.
  Removing it from a source takes that source out, and deletes the automation
  when it was the last.
- The hub filters linked triggers by the commanded device only, so "Controls"
  reads all of them. "Used by" made the same read before.
- One Save may write both sections. They run one after the other, a refusal in
  one leaves its edits pending and does not stop the other, and a create or a
  delete that landed is not sent again.
- Keyed events and event pulses stay in "Used by": they are features of a
  composition, not automations.

## Enforcement

`customize-registry.ts` names the "Controls" row as the linked side, and
`customize-kind-contract.spec.ts` fails if the kind returns to "Used by".
`link-sides.spec.ts` holds the one-writer rule; the two heavy specs of
`useDeviceLinks` run each section against the same hook. That nobody writes a
second hook is review only.
