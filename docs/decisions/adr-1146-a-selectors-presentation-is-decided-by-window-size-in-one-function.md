---
id: D1146
title: A selector's presentation is decided by window size, in one function
status: accepted
date: 2026-12-09
supersedes:
applies-to:
  - packages/ui-library/src/selector/**
---

## Context

Selectors (single, multi, menu, date) were built per client and per kind. On
the phone the same facet opened a centred dialog in one place, a bottom sheet
in another and an inline chip row in a third, chosen by the OS
(`sheetPresentation(os)` in the viewer) or by the component that happened to
own it. A phone browser got the desktop dialog; a landscape phone got a popover
that did not fit. The earlier attempt, a per-OS rule recorded in a viewer
note of 2026-10-21, fixed the iPad case and left the rest, because the OS is
not what decides whether a popover fits.

## Decision

A selector opens in one of two forms, chosen by the window and nothing else,
by `selectorPresentation({ width, height })` in
`@dominevo/ui-library/headless`: **compact** (width under 768 px, or height
under 500 px) opens a **bottom sheet**, everything else an **anchored
popover**. It never depends on the kind of selector, the page or the OS. The
function, the options model, the keyboard rules and the accessibility roles are
DOM-free and live once in the headless core; each platform renders them in a
thin file of its own.

## Consequences

- A phone browser gets a sheet, not a centred dialog; a phone in landscape gets
  a sheet, not a popover with no room.
- A renderer never calls `useIsMobile` or `sheetPresentation` to open a
  selector; it calls the one function.
- The core must stay free of the DOM and React Native, so a React Native
  plugin bundles it as is (guarded by a spec). Beside `react` and its own files
  it imports only `@dominevo/types`, for the search every selection component
  shares (planning#1713).
- The viewer note of 2026-10-21 (per-OS sheet presentation) no longer applies
  to selectors; it stays valid for non-selector sheets until they are moved.

## Enforcement

`selector-presentation.spec.ts` pins the two breakpoints,
`selector-core-dom-free.spec.ts` pins the core's imports, and the conformance
cases in `selector/conformance` are run by each renderer's spec. A renderer
that decides on its own is caught in review only until the guards planned in
planning#1093 land.
