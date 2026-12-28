---
id: D1313
title: A link that swings is paused by the engine, then follows its origin once
status: accepted
date: 2026-12-29
supersedes:
applies-to:
  - packages/types/src/automation/run/link-brake.ts
  - packages/addon-admin-ui/src/components/device/customize/triggers/link-loops.ts
---

Extends the linked triggers of
[D1086](adr-1086-an-operator-linked-trigger-is-an-automation-template-instance-on-the-target.md).

## Context

A link can start from a two-state reading (planning#1714), so two devices can
follow each other. They come to rest once both are in the same state, and the
first version relied on that. It is false when a device takes time to answer:
switched on, and off again before the other has reported, the two changes chase
each other for ever (524 commands in 4 minutes with 900 ms of latency).

- **Not commanding a target for a change the link itself caused** was rejected:
  each direction is an automation of its own, in its own process at times, and a
  device does not say who changed it.
- **Not commanding a target that is already in the wanted state** was rejected:
  while the two swing, the target never is.

## Decision

The engine counts the starts of a link from a state. One that started 6 times
within 30 seconds sends nothing at the next start and for the 60 seconds after
it, and says so in the log and in the trace. That breaks the chain. Then it reads
its origin once, and acts only if the origin is in the state of the link at that
moment; a state that is not known is asked for again.

A link towards a device with a lower number waits 10 seconds longer. Without it,
two links that chase each other in opposite directions end the pause together and
swap the states again.

Only linked triggers are braked, and only from a state a command can change. A
door or a motion sensor cannot be part of a circle of commands.

## Consequences

- A person who switches a light more than 6 times to the same state in half a
  minute sees the other device wait up to 70 seconds, then follow.
- A round slower than 5 seconds does not meet the brake.
- A circle with no state to rest in (one follows, the other does the opposite)
  would start again after each pause. The dialog refuses such a link.

## Enforcement

`link-brake.spec.ts`: the real pair of links with 100, 500 and 900 ms of latency,
both switched at the same instant, and the cases that must never meet the brake.
