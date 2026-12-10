---
id: D1157
title: A list picker's filter row is library selectors, always drawn, the same at every width
status: accepted
date: 2026-12-10
supersedes:
applies-to:
  - packages/ui-library/src/composites/add-many-dialog/ShellFilterRow.tsx
  - packages/ui-library/src/composites/add-many-dialog/ShellListing.tsx
  - packages/ui-library/src/composites/selection-shell/SelectionShell.tsx
---

## Context

D1138 put every list choice (add many, pick one, scope) inside `SelectionShell`
and gave it "a search field and one filter button". What was built under that
sentence drifted from it, and the operator rejected the result (planning#1124):

- Group by was a run of chips in a row that scrolled sideways, so a picker in a
  dialog showed a horizontal scrollbar under its search field;
- the row was drawn only when there was something to filter, so the same picker
  changed shape between two hosts;
- a phone had a second, hand-built layout (a grid of triggers opening private
  sheets) that had to be kept in step with the desktop one, and was not;
- the selected strip of the narrow layout had a Collapse / Show all control that
  changed nothing the operator could see;
- the facet lists, the Group by segments and the phone sheets were private
  look-alikes of the library `Select` and `Selector`.

## Decision

The row under a list picker's search is one toolbar, built only from library
selectors, drawn always and identically at every width:
`Group by [Select]  [facet Selector chip]…  Show [Select]  X`.
Group by and the owner's own narrowing ("Show") are single-choice `Select`s; each
facet is a multi-choice `Selector` chip (`emptyMeans="all"`) that states its own
count. The controls wrap and never scroll sideways. One X, outside the wrapping
run, clears the search text and every facet; it is disabled, not hidden, when
there is nothing to clear, and it does not touch Group by or Show, which are
views and not filters. A control with a single option keeps its place disabled
(Group by) or is not drawn (a facet with one value). Every control is 44 px high
on a compact window and dense from `sm` (`h-11 sm:h-8`), as are the remove
buttons of the selected strip. The strip never collapses: it is bounded and
scrolls inside itself, and with nothing picked it is one line.

This amends the "one filter button" wording of D1138; the rest of D1138 stands.

## Consequences

- There is no phone variant of the row: the selectors themselves open an anchored
  list on a regular window and a bottom sheet on a compact one. A new filter is a
  new facet or a new `Select` in the row, never a new layout.
- `Selector` gained `triggerClassName` so a host can give its trigger a touch
  height. It carries sizing only, never a colour.
- On a 390 px window the row takes two or three lines (Group by on its own
  line). That height is the price of touch targets and of never hiding a filter.
- Rejected: the chip run with a sideways scroll (the reported defect); a
  separate phone grid (two layouts to keep in step); a single "Filters" button
  opening a panel (hides what is active and costs a tap per change); a
  collapsible selected strip (a control with no visible effect).

## Enforcement

Specs: `add-many-dialog.spec.tsx` (the row is always drawn, wraps, has no
`overflow-x`, the X sits outside the wrapping run and clears search and facets
only, touch heights), `selection-shell.spec.tsx` (no collapse control, one-line
empty strip), `selector.spec.tsx` (`triggerClassName`). That the row is
built from `Select` / `Selector` and not a private look-alike is review only.
