---
title: Design inventory (what the admin UI does today, and where it goes)
last-verified: 2026-12-29
covers:
  - scripts/design/inventory/**
  - scripts/check-design-inventory.ts
---

# Design inventory

Admin UI v2 is drawn from zero. The inventory is how nothing is left behind: a
list of everything today's admin UI lets a person see and do, generated from the
source, and a file with one destination for each page, tab and window. It says
what must be **possible** in v2, never how it looks.

| What | Who writes it | In git |
| --- | --- | --- |
| `scripts/design/inventory/destinations.json` | A person. The command only adds what is new, as `todo`, and takes out the `todo` lines of what is gone | yes |
| The list itself, `inventory.json`, and the pages to read | The generator, each time `--export` is run | no: `scratchpad/design-inventory/` |

## Commands

```bash
npm run design:inventory                      # counts by kind, area and destination, and what is new
npm run design:inventory -- --accept          # give what is new a line, as todo
npm run design:inventory -- --export [dir]    # one page to read for each area, with boxes to tick
npx tsx scripts/check-design-inventory.ts     # the guard
```

The export is for a person who does not read code: start at `index.md`. Ticking
a box there changes nothing: the destinations file is what counts.

## The destinations

Each group gives one destination to the ids it names:

```json
{ "to": "merged", "place": "Devices, side panel", "entries": ["dialog:devices.quickLook"] }
```

| `to` | Means | Also needs |
| --- | --- | --- |
| `todo` | Nobody has decided: fails in a strict area | |
| `design` | It is being drawn | |
| `merged` | It becomes part of something else in v2 | `place` |
| `dropped` | It is left out | `reason`, and `approved`: the day the operator said yes |
| `pr` | It is being built | `number` |
| `done` | v2 has it | |

- Every **page, tab and window** (dialog, sheet, drawer) has a line of its own,
  named by its id. It never takes the destination of the page it opens from, so
  a new window is seen even in a page that is done.
- A **detail** (an action, a form, a value, a menu entry) follows what it is in.
  Give it a line only when it goes elsewhere.
- Some details are in no page, tab or window: the settings form an addon brings,
  a widget, a part used on many pages. They follow nothing, and count as
  undecided until they have a line.

A `note` is free text; on a `todo` group it is the name of the area, and
`--accept` adds the new lines of that area there.

## The guard

`check-design-inventory` reports and passes: something new, a line for something
that is gone, a line twice, a group it cannot read. It fails only in an area
listed under `strict`, an id of `scripts/design/inventory/areas.ts`:

```json
{ "strict": ["devices"], "groups": [] }
```

There, a page, tab or window without a destination or with two fails, and so
does a detail that is in none of them and has no line. A line that is still
`todo` fails too, because nobody has decided: `--accept` alone does not make the
guard pass there, a person gives the new line another destination. An area
becomes strict when its v2 starts, after somebody compared its list with the
running page by hand and decided every line. A line for something that is gone never fails: its area is not known any
more.

## Ids

| Entry | Its id is made of |
| --- | --- |
| Page, menu entry | The address: `page:/devices` |
| Tab | Its page and its own id: `tab:/system/network#addresses` |
| Dialog | The text key of its title: `dialog:lockAccess.pin.title` |
| Action, information, settings form | Where it is, and the API method |
| Widget, addon form | The addon, and the id it registers |

Moving a file or renaming a component keeps these. Some ids do change with a
component name: a dialog with no text key for a title (`dialog:@Component`), two
dialogs with one title (`~Component`), live content (`::table:component`), a
part used on many pages (`part:Component`), a settings form whose source is not
read, and what is not understood (`unknown:Component`). What is inside a renamed
dialog or part changes with it. After such a rename the guard names the old id and
the new one; put the new id in the place of the old.

## What it cannot see

The generator reads syntax trees: no server, no browser, no types. What it
finds and cannot read is an entry of the kind `unknown`, with its place. It does
**not** list:

- plain messages and hints that are neither a control, a heading, a labelled
  value nor a column: a lost-connection banner, a version in a footer;
- what a pointer does without a button, such as dragging to resize;
- the single fields of a form that an addon describes with a schema: the form is
  one entry for each addon;
- tabs and widgets an addon adds under a name made at run time.

A condition is in words when the generator knows it (administrator, an installed
addon, a camera), and otherwise the code of the condition; the export then says
"in some cases only".

A new way to write tabs, a dialog, a confirmation or a schema is taught to it in
`primitives.ts`, `tabs.ts`, `objects.ts` or `addons.ts`, with a fixture in
`scripts/__tests__/design-inventory-walk.spec.ts`.
