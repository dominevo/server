---
id: D1175
title: A multi-lens camera is a container with one camera per lens
status: accepted
date: 2026-12-13
supersedes:
applies-to:
  - packages/addon-provider-reolink/src/lens-container.ts
  - packages/addon-provider-reolink/src/lens-group.ts
  - packages/addon-provider-reolink/src/multifocal-topology.ts
---

## Context

A camera with two lenses and a motorised zoom lens (a TrackMix type) answers on two
channels, one per lens, behind one address and one login; behind a hub both lenses share one
channel and are told apart by a stream variant. The addon refused it: one device cannot
show two pictures. A dual-lens camera with ONE channel (a Duo) has one stream and was never
affected. Splitting by guessing from the model name was rejected: the library reports the
lenses (`lensCount`, per-lens channel and function), and that report is the only source.

D1067 settled the shape for a derived view: a second picture of a source is its own camera,
never a second stream of the first.

## Decision

A camera whose library analysis reports two or more lenses is a CONTAINER with one CAMERA
child per lens (`<id>-wide`, `<id>-tele`; stable keys, so a re-sync never drops or recreates
one). A camera with one lens stays a plain camera, byte for byte. The container holds the
address and login once; the wide lens logs in and owns the session; the tele lens borrows it
(behind a hub, the hub's session is borrowed as before). Each function has ONE owning lens:
wide carries motion and AI events, accessories, intercom, presets and clips; tele carries zoom
and pan/tilt. The container's primary child is the wide lens, then the tele one.

## Consequences

- Stream ids gain a `tele-` segment; the wide lens and every non-multi-lens id are unchanged.
- The container's address and password are copied to a standalone lens camera for restore;
  a live read goes through the lens group, so an edit on the container reaches the next login.
- Behind a hub only the wide lens takes the channel's pushes; the tele lens follows its state.
- What a real camera answers (channel numbers, event channels, concurrent streams on one socket)
  is hardware-only and listed in the planning issue.

## Enforcement

Specs: `lens-group.spec.ts`, `lens-container.spec.ts`, `lens-wiring.spec.ts`,
`stream-routing-lens.spec.ts`. Review only for the hardware facts.
