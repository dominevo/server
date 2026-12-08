---
id: D1138
title: Every device selector is content inside one of two shells, and it lists only what is compatible
status: accepted
date: 2026-12-07
supersedes:
applies-to:
  - packages/ui-library/src/composites/selection-shell/**
  - packages/ui-library/src/composites/columns-shell/**
  - packages/ui-library/src/composites/device-picker/**
  - packages/ui-library/src/composites/device-value-picker/**
  - packages/ui-library/src/composites/device-value-field/**
  - packages/addon-admin-ui/src/components/device/customize/source-selector/**
---

## Context

The admin UI had about twenty device selectors in roughly 5,100 lines (inventory in
planning#1006). They grew one per use: DevicePicker and DeviceValuePicker do the same
multi-select job with parallel props (`emptyMeansAll`, `savedHadDevices`, `emptyLabel`).
Picking one device has three forms, picking an event three, a device command two.
SourceSelector draws five draft-then-confirm selections.

The operator's complaints were the same on every one of them:
- the list scrolled the whole page, so the picked items scrolled out of view;
- a picked item could not be removed from the column that showed it;
- the three-column command dialog was unreadable at the widths it actually had.

Fixing each selector separately (#1004 made the command dialog two columns, #984
moved the composite onto one page) fixed one host and left the other nineteen as they
were. Some selectors also listed devices or values that could not be used. The model
for group members even computed an `incompatible[]` list. The operator: unsupported
items are of no interest and are shown nowhere.

## Decision

A selector is content inside one of two shells in ui-library.

- `SelectionShell` is for a list choice. It has a search field and one filter button,
  and its list scrolls inside a bounded height (it fills its host, or is capped at
  `min(70vh, 34rem)`), so the page never scrolls. The picked items are always visible,
  each with a remove control.
- `ColumnsShell` is for a choice in two or three parts. Its columns are numbered and
  read left to right.

Both lay themselves out from their CONTAINER's width, not the viewport's:
- wide: the picked items are a column on the right;
- narrow (under 720 px): they are a strip of pills above the list;
- phone: a sheet with a bottom bar and a separate Selected view.

`ColumnsShell` turns into steps on a narrow container or a phone.

Every selector asks for compatible items only, through the `requires` filter. An item
that cannot be used is never listed, never counted and never offered behind a
"show more" link.

## Consequences

- The seven selector families each become one component built on a shell:
  - scope: all or only some;
  - one device;
  - add many, as a draft;
  - group members;
  - device and value;
  - event;
  - device command.
- The call sites migrate in phases. Each phase ships on its own, with `ui:shots`
  taken before and after.
- The two command UIs (templates and flow) become one.
- So do the three event forms (automation trigger, template event, customize
  pulse or span).
- Old pickers are deleted when their last call site has moved, not kept as aliases.
- Outcome: the ui-library `DevicePicker` was deleted in phase 5 (planning#1006), when its last caller moved.
- The viewer's pickers are not covered. A viewer layout change is co-designed
  separately.

## Enforcement

- Each shell has specs for:
  - the list scrolling inside its box;
  - the picked items staying in the DOM while the list scrolls, each with an
    accessible remove control;
  - the container-width breakpoints.
- After the last phase, a guard refuses imports of the retired pickers.
- Until then: review only.
