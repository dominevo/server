---
title: addon-osd-manager — package notes
covers:
  - packages/addon-osd-manager/**
  - packages/types/src/capabilities/osd-manager.cap.ts
---

# addon-osd-manager — package notes

The OSD manager binds a camera's firmware overlay slots to live state and
writes a slot only when its rendered text changed. It also keeps per-camera
**virtual layers**, which the hub renders and the viewers draw over the picture.
The contract is `packages/types/src/capabilities/osd-manager.cap.ts`.

## Virtual layers

A virtual layer is a line of text the hub renders for one camera. It is
configured like a slot (a value or a named template, a schedule, a display
gate) plus one of nine anchors, named as a 3×3 grid: `top-left`, `top-center`,
`top-right`, `middle-left`, `middle-center`, `middle-right`, `bottom-left`,
`bottom-center`, `bottom-right` (`OsdVirtualAnchorEnum`). A layer is **never
written to the camera**, so the firmware character limit does not apply and a
camera with no firmware overlay can still carry layers. A camera with layers
and no slot bindings still counts as bound.

- **Store.** The list lives next to `slotBindings` in the addon's per-device
  store, under the key `virtualLayers`. Layers round-trip through the same Zod
  schema on every read and write.
- **Render.** A layer travels the slot render path under the id
  `virtual:<layerId>`, so it shares the template batch, the display gate and
  the watch map (a sensor change re-renders it, throttled). Virtual slots take
  their own branch: no firmware ceiling is passed to the renderer and
  `writeOverlay` is never called for them. A line whose gate is closed, whose
  layer is off, or whose text is empty is absent. A template the hub refuses
  drops only its own line and is logged once per reason, tagged with the
  camera's `deviceId`.
- **Failed reads.** A layer read that fails changes nothing: the virtual part of
  the pass is skipped and the lines already rendered stay (D49).
- **Memory.** Rendered lines are held in memory only. They are not persisted and
  the next render pass rebuilds them.
- **Methods.** `setVirtualLayer` and `removeVirtualLayer` are admin tier and
  render or clear the line at once. `getDeviceOsd` also returns
  `virtualLayers`. `getVirtualOsd({ deviceId })` is the viewer-tier read
  (`auth: 'protected'`, `access: 'view'`, `role: 'device'`): the hub's scope
  matcher reads `input.deviceId`, so a person receives the lines of a camera
  their grant covers and is refused any other. It answers only for layers still
  stored, so a removed layer disappears at once.
- **Copy.** `copyDeviceConfiguration` copies the layers with the slots when the
  source camera has any. Camera-scope conditions do not follow the copy. A
  source with no layers leaves the target's own layers as they are.
- **Change signal.** When a camera's lines change, the addon emits
  `EventCategory.OsdVirtualChanged` (`osd.virtual-changed`, payload
  `{ deviceId }`) through `ctx.eventBus`. It is telemetry (D8): viewers also
  refetch on a timer.

## Viewer and embed rendering

The viewer draws the lines; the hub owns the text. The lines are client-rendered
only: nothing is burned into the stream (operator decision, 2026-12-06).

- **Reads.** A tile asks `getVirtualOsd` for its camera on mount, again on the
  `osd.virtual-changed` event for that camera, and on a timer of at most 30 s
  (`VIRTUAL_OSD_REFRESH_MS`), because an event may be dropped. A tile shows no
  hub lines until the first answer. A failed or unreadable answer keeps the
  lines on screen, and an answer that is not a line list is unknown, never
  empty.
- **Hubs without the method.** A hub that does not know `getVirtualOsd` is
  logged once per embed; the tile shows no hub lines.
- **Anchors.** The tile maps the hub's grid onto its own anchors:
  `middle-left` → `left-center`, `middle-right` → `right-center`,
  `middle-center` → `top-center`. The tile has no centre cell, because that is
  where the play and loading controls sit, so a `middle-center` line is moved to
  `top-center` and logged, never dropped. The other six names are the same on
  both sides.
- **Dropped lines.** A malformed entry, an empty text, a repeated id or an
  unknown anchor drops only that line, and the drop is logged with the camera's
  `deviceId`. The rest of the answer is kept.
- **Stack.** Each line is one chip in the tile's overlay stack at its anchor.
  Hub lines come after the tile's own items at the same anchor and keep the
  hub's order. They stay visible when the tile's controls fade.
- **Readouts removed.** The viewer-side overlay readouts (their config, their
  editor and their embed schema) are gone. A stored `readouts` field is dropped
  when the overlay configuration is read. The hub lines are the only composed
  text on the picture.
- **Native viewer.** The native app's overlay model already orders `virtual:`
  items, but no native screen calls `getVirtualOsd` yet. The embed player is the
  only surface that fetches and draws the lines.
