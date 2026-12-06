---
title: addon-osd-manager — package notes
covers:
  - packages/addon-osd-manager/**
---

# addon-osd-manager — package notes

The OSD manager binds a camera's firmware overlay slots to live state and
writes a slot only when its rendered text changed. See
`packages/types/src/capabilities/osd-manager.cap.ts` for the contract.

## Virtual layers

A virtual layer is a line of text the hub renders for one camera and viewers
draw over the live picture. It is configured like a slot (a value or a named
template, a schedule, a display gate) plus one of the viewer's nine anchors
(`top-left` … `bottom-right`). It is **never written to the camera**, so the
firmware character limit does not apply and a camera with no firmware overlay
can still carry layers.

- **Store.** The list lives next to `slotBindings` in the addon's per-device
  store, under the key `virtualLayers`. A camera with only layers is in the
  bound-camera index and in the reconcile's definition of "bound".
- **Render.** A layer travels the slot render path under the id
  `virtual:<layerId>`, so it shares the template batch, the gate and the watch
  map (a sensor change re-renders it, throttled). No `maxCharacters` is passed
  and `writeOverlay` is never called. A line whose gate is closed, whose layer
  is off, or whose text is empty is absent; a template the hub refuses drops
  only its own line and is logged once per reason with the camera's `deviceId`.
  Rendered lines are kept in memory and rebuilt on the first tick after a
  restart.
- **Methods.** `setVirtualLayer` and `removeVirtualLayer` are admin tier;
  `getDeviceOsd` also returns `virtualLayers`. `getVirtualOsd({ deviceId })` is
  the viewer-tier read (`auth: 'protected'`, `role: 'device'`): the hub's scope
  matcher reads `input.deviceId`, so a person receives the lines of a camera
  their grant covers and is refused any other. `copyDeviceConfiguration`
  copies the layers with the slots.
- **Change signal.** When a camera's lines change, the addon emits
  `EventCategory.OsdVirtualChanged` (`osd.virtual-changed`, payload
  `{ deviceId }`) through `ctx.eventBus`. It is telemetry (D8): a viewer also
  refetches on a timer of 30 s or less.
