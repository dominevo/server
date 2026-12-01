---
covers:
  - packages/types/src/events/addon-event-kinds.ts
  - packages/system/src/kernel/addon-event-gate.ts
last-verified: 2026-12-01
---

# Addon events

An addon tells the operator something without a kernel change.

1. Declare: `defineAddonEvents({ 'cooling-off': { label, group, noise?, payload: z.object(...) } })`,
   exposed as the addon's `eventKinds`.
2. Emit: `emitAddonEvent(ctx.eventBus, events['cooling-off'], { reason })`. The bus
   is guarded: an undeclared kind or a payload off the schema is dropped, logged once.
3. Register: the kinds ride the existing `registerNode` (UDS frame, agent
   handshake). The hub parses them (`parseAddonEventKinds`), drops and logs invalid
   entries, and `nodes.listAddonEventKinds` lists the rest. Limits: 64 kinds per
   addon, 8 KiB per schema.
4. Notify: a rule on the `addon-event` system kind naming `<addonId>/<kind>`.

Rules: events are telemetry and may be dropped; `noise: true` skips ring retention;
a payload key must not name a secret (`check-addon-event-payload-secrets`); the
label is snapshotted at emit time, so a rule outlives a renamed kind. Hub-main
in-process addons do not declare kinds yet.
