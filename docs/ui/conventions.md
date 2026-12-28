---
title: UI conventions
applies-to:
  - packages/addon-admin-ui/src/components/device/IntercomPanel.tsx
  - packages/addon-admin-ui/src/components/form-builder/TabbedSettingsForm.tsx
  - packages/ui-library/src/lib/tailwind-variants.ts
  - packages/ui-library/src/lib/responsive.ts
  - packages/ui-library/src/index.ts
  - packages/types/src/search/tolerant-search.ts
  - packages/ui-library/src/composites/__tests__/export-panel-scales-down.spec.ts
  - packages/ui-library/src/primitives/dialog.tsx
  - packages/ui-library/src/primitives/floating-panel.tsx
  - packages/ui-library/src/primitives/bottom-sheet.tsx
  - scripts/check-safe-area-overlays.ts
covers:
  - packages/addon-admin-ui/src/**
  - packages/ui-library/src/**
last-verified: 2026-10-09
---

# UI conventions

The rules every UI change in this repository follows — admin UI, ui-library and
addon pages. Part of [`docs/ui/`](README.md); the workflow that applies them is
the `dominevo-ui` skill. Moved here from `docs/architecture/ui.md` on
2026-10-09 unchanged in substance; that page keeps the architecture.

## Use the library

Before building a panel, check `@dominevo/ui-library` for it: `StreamPanel`,
`CameraStreamPlayer`, `AutotrackSection`, `DataTable`, `DeviceTable`, `LogStream`,
`EventStream`, `NodePicker`, `PHASE_CONFIG`, `useDeviceWebrtc`,
`useDeviceDetections`. Do not fork a composite — extend it or add a prop.

Not everything shared-looking is in the library: `IntercomPanel` and
`TabbedSettingsForm` are admin-UI-local
(`packages/addon-admin-ui/src/components/device/IntercomPanel.tsx`,
`packages/addon-admin-ui/src/components/form-builder/TabbedSettingsForm.tsx`).
Check the library's barrel (`packages/ui-library/src/index.ts`) before importing
one by name.

## One shared search for the lists a person picks from

A list a person SELECTS from is searched with the shared search, never with its
own `includes`: `tolerantSearch` (best first), `tolerantFilter` (keeps the order
of the list) or `matchesTolerantly` (one row), all from `@dominevo/types`
(`packages/types/src/search/tolerant-search.ts`). Accents and case do not count,
the words come in any order, and each word must match something. A word of five
letters or more may hold one typing mistake, from eight letters two; a word of
four only two neighbours swapped; a word with a digit none. One or two letters
match only where a word starts. Say what a text IS:

- `name` — what the row is called; a match here ranks first;
- `details` — kind, role, room, integration (`deviceKindNames` gives the kind
  and role in every language);
- `codes` — a serial, address, path or technical name, found by any exact piece
  of it, digits too;
- `ids` — a number, found only when it is typed whole.

The rules are pinned by `packages/types/src/search/tolerant-search-vectors.json`;
change a rule there first. The hub's `deviceManager.search` uses the same rules.
A `DataTable` filter gives its texts to `fieldsOfTexts`, which reads one with a
digit and no space as a code: hand it one text per field, never a joined string.
The device selection copied from the app (`device-picker-model.ts`) still has its
own matching.

Logs, events, ids and state values stay exact: there a near match is a wrong
answer. A list that is cut says how many rows are not shown.

## Field-learned rendering facts

**An icon is DATA; the renderer supplies the component.** A glyph baked into a
string on the server can never be drawn any other way. `enabledAudioClasses`
built each label as `${emoji} ${name}` server-side, so the admin drew the 25
sound classes as emoji while the viewer already drew the same taxonomy from the
lucide `EVENT_KIND_ICONS` set — two icon vocabularies for one taxonomy, and the
settings surface spoke the one nothing else did. A config option now carries
`ConfigOption.iconId` and each renderer maps it: `resolveEventKindIcon`
(`lucide-react`) on the web, the viewer's `lucide-react-native` map on native.
If you find yourself concatenating a glyph into a label, the glyph is being
chosen in the wrong package.

**One axis of `overflow` is never just one axis.** Per CSS Overflow, `visible` is
not combinable with `hidden` / `auto` / `scroll`: set one axis to any of those and
the other is promoted from `visible` to `auto`. The element becomes a scroll
container in **both** directions — and a scroll container silently disables
`position: sticky` for every descendant, because sticky resolves against the
nearest scrolling ancestor and a non-scrolling one never moves.

This has bitten three separate components here:

| Where | Written as | Consequence |
| --- | --- | --- |
| `NodeCard` | `overflow-hidden`, only to clip to the border radius | no sticky tab bar or table header inside the card |
| `AdminPage` | `overflow-x-hidden`, to stop the page h-scrolling | `FormSaveBar`'s `sticky bottom-0` never pinned, on every admin page |
| `SchemaTabBar` | `overflow-x-auto` below `md` | a one-row tab bar with two scrollbars |

Fixes, in order of preference: drop it (round the child instead, as `NodeCard`
does); use **`overflow-x-clip`**, which clips identically and *does* combine with
`visible`, so the other axis is left alone (`AdminPage`); or let the content wrap
so no overflow exists (`SchemaTabBar`).

**A collapsing panel height eats the scroll position.** Tab surfaces render only
the active panel, so a switch unmounts a tall panel and mounts a short one — and
the replacement's first frame is usually a loading stub. The scroll container's
`scrollHeight` collapses in one commit, the browser clamps `scrollTop` to ~0, and
when the query resolves the height returns but the position does not. That is the
"bounce" reported on mobile, where container-query forms are 3–5× taller and the
delta is correspondingly larger.

`StableTabPanel` fixes the cause: hold the outgoing height until the incoming
panel catches up, so nothing ever shrinks and there is no clamp to recover from.
Wrap any tab content that mounts a query-backed panel in it.

Note what does **not** work, because it looks obvious: measuring `offsetHeight` in
a layout effect keyed on the tab. Every effect runs after React has committed the
new children, so the DOM already reports the *incoming* height. The height must be
sampled continuously in post-paint callbacks, which lag by exactly one panel —
that lag is the mechanism.

**Do not refresh a time-ordered list under someone reading it.** The Events feed
invalidated on live pipeline activity, so new events entered at the top and the
card being examined slid down. `useEventsLiveRefresh({ paused })` keeps
subscribing and coalescing but defers *applying* the result while the operator is
engaged — a detail panel open, a selection in progress, or scrolled into the grid
(`useScrolledPast`) — then flushes on disengage, with a sticky "New events —
refresh" pill in the meantime. Refreshing a list only helps when nobody is using
it.

**`position: fixed` never sees the app shell's safe area.** `AppLayout` pads by
`env(safe-area-inset-*)` and `index.html` opts into `viewport-fit=cover`; both are
correct and neither reaches a `fixed` overlay, which resolves against the VIEWPORT
regardless of where it is mounted. `fixed top-4` is 16px from the PHYSICAL top of
the screen while `safe-area-inset-top` is ~47–59px on a notched iPhone — that is
the restart toast rendering over the iOS status-bar clock. So every
viewport-anchored surface spells its offset
`top-[calc(env(safe-area-inset-top)+1rem)]` (each term collapses to the old
literal where the insets are 0, so nothing moves off-notch), and a surface flush
with an edge absorbs the inset as PADDING instead — `bottom-sheet.tsx`,
`floating-panel.tsx` and `dialog.tsx`'s sheet variant, or the sheet's last row is
untappable. A dialog CENTRED on the viewport has to subtract **twice the larger**
inset from its height cap to clear both asymmetric edges at once.

This one is invisible in review (`top-4` looks obviously correct) and identical in
every desktop browser and every non-notched device, so it is a guard rather than a
convention. `scripts/check-safe-area-overlays.ts` scans
`packages/addon-admin-ui/src` and `packages/ui-library/src` for three shapes —
`fixed` + a bare edge token, `fixed bottom-0` with no bottom padding, and a
`100dvh`/`100vh` height cap that does not subtract the insets — and also fails if
`viewport-fit=cover` ever leaves `packages/addon-admin-ui/index.html`, without
which every `env()` in the tree silently resolves to 0. A `fixed inset-0` scrim
and viewport-centred `translate` positioning are deliberately not flagged. The
viewer is out of scope: it is React Native and solves this with
`react-native-safe-area-context`, not CSS.

**A disabled `Button` shows no tooltip of its own.** The library's `Button`
carries `disabled:pointer-events-none`, so a `title` on a disabled button never
appears on hover. A control that stays on screen disabled at an edge (the
automation editor's move arrows, `pages/build/automation/MoveButtons.tsx`) puts
the reason on a wrapping `<span title>` and keeps both directions drawn, so the
controls never jump and an edge never looks like a missing feature.

**One number rule.** A reading or measurement goes through `formatNumeric(value,
precision)` (`@dominevo/ui-library`): the precision the operator set in Customize
wins (`toFixed(precision)`, zeros kept), with none it shows at most two decimals,
trailing zeros trimmed, and a tiny non-zero value reads `<0.01`. A value that
belongs to a device passes that device's resolved precision (a card reads
`CardCommon.precision`). A hand-written `toFixed(` or `maximumFractionDigits` in
ui-library / admin-ui runtime code is refused by
`scripts/check-no-adhoc-number-format.ts`; its allowlist names the non-readings
(byte sizes, geometry, whole-number ms/fps/percent, coordinates) with a reason each.

## Type scale

Text sizes are seven named tokens (`--text-*` in `dominevo-theme.css`), in rem,
so they follow the root font size: the fluid root (16 px up to ~1600 px wide,
19 px at 3000 px) and the user's "Interface size" (Compact / Default / Large,
account preference `admin.interface`, Settings → Your settings).

| Class | Size | Use |
| --- | --- | --- |
| `text-caption` | 11 | badges, axis labels, dense meta |
| `text-label` | 12 | field labels, hints, table meta |
| `text-body` | 13 | the default reading size (`text-xs` is also 13) |
| `text-body-lg` | 14 | emphasised body, row titles |
| `text-title` | 16 | card and dialog titles |
| `text-heading` | 20 | page headings |
| `text-display` | 28 | a hero number or page title on a wide screen |

- Never `text-[Npx]`: `ui:check` reports it as `raw-font-size`. Existing code was
  moved by `tsx scripts/ui/codemod-font-size.ts --write` (<=11 caption, 12 label,
  13 body, 14 body-lg, 15-17 title, 18-23 heading, >=24 display); run it, dry,
  on a package that still has the old classes.
- Never an opacity modifier on a foreground token (`text-foreground-subtle/60`):
  `ui:check` reports it as `faded-text` and `check-no-faded-text` fails on it. The four tokens are the whole
  contrast ladder; a fainter text is `text-foreground-disabled`, or not shown.
- A token sets the size only, never the line-height (use `leading-*`).
- Rem-based means a fixed `h-[28px]` next to `text-body` does not grow with
  it: size controls with the spacing scale (`h-7`), not pixels.
- `PageShell` takes the full width of its area (no page-wide cap, no centring);
  a hint or description paragraph carries `max-w-prose`. A page that must be
  narrower passes its own `max-w-*` in `className`.
- `cn()` knows the size tokens (`lib/cn.ts`); a new token must
  be added there too, or tailwind-merge reads `text-<name>` as a colour.

## Narrow viewports

[D43](../decisions/adr-0043.md): a concession that only holds at desktop width is
a token in `lib/responsive.ts` carrying its own breakpoint, consumed by a
primitive. `sticky`, a fixed label width and `truncate` never appear
unconditionally in a shared component.

| Want | Use | Below the breakpoint |
| --- | --- | --- |
| A label/value settings row | `<SettingRow>` | stacks at `sm`: label above, value full-width, wrapping |
| A device table | `<DeviceTable>` / `<DeviceFleetTable>` | the NAME pin is off below `md`, the column scrolls with the rest and the name is never cut |
| Any other table | `<DataTable>` | ≥ 4 columns become one card per row; fewer keep their rows |

**Horizontal padding COMPOUNDS, so a nested container states it responsively.**
No single value has to be large for this to bite: `AdminPage`'s `p-4`, an
expanded panel's own `p-4` and its rows' `px-4` are three layers of 16 px a
side, which on a 320 px phone is **96 px — 30% of the viewport** — spent on
margins before any content, and invisible on a desktop. The operator reported it
on Connectivity → Export, 2026-09-10. Write `p-2 sm:p-4`: a bare `px-4` inside a
shared component is a desktop measurement wearing no qualifier, and
`composites/__tests__/export-panel-scales-down.spec.ts` refuses one.

**A badge whose text length varies with the DATA cannot define a column.** The
storage rows put the provider id (`FILESYSTEM-STORAGE`, eighteen characters;
`SMB-STORAGE`, eleven) at the head of a flex line, so every row's name, path and
capacity bar started wherever that row's badge happened to end — a staircase
where a scale was meant. Put the badge in a fixed slot and let it keep its own
size inside it; stretching a short badge to the longest id draws a box mostly
made of air. Reserve the slot at `sm:` only: on a phone the row wraps anyway and
128 px of label column is 40% of the viewport.

`DataTable` is always a table: on a phone it scrolls sideways inside its own
container and the page body never moves. There is no card mode and no switch
for one — a card list loses the column alignment the table exists for.
**Never** answer "wide table on a phone" with a smaller font or a card stack.
See "Table conventions" in [admin-patterns.md](admin-patterns.md#table-conventions)
for `maxBodyHeight`.

The device table's pin sits at `md` for a reason worth keeping: below `md` every
optional column has already folded away (`COLUMN_BREAKPOINT_CLASS`), so a pinned
NAME holds its width against nothing and pushes the remaining column off-screen.
A sticky first column earns its keep only where the other columns still fit
beside it.

**The name column is the flexible one.** An earlier pass let the name size
its own column below `md` and carried the overflow in a sideways scroll. On a
phone that clipped the name on the LEFT and left the header showing only
"PREVIEW". Now, below `md` (`NAME_COLUMN_WIDTH_CLASS`), the name takes the width
the controls leave and wraps rather than being cut. From `md` up the fixed
`w-64` width, the one-line name and the pin apply.

**The controls column has one maximum width, the same for every device type**
(`CONTROLS_CELL_MAX_CLASS`). The table sizes the column to its widest cell, so
without a bound one dimmer takes its width from every row's name. The cell is
one line; a control past the bound folds inside it (`FleetControlsBound`):

- a control marks its secondary pieces `data-row-fold` (the slider beside a
  switch, the mode list beside a thermostat's steps); the unmarked rest is the
  row's main control and always stays. `data-row-fold="phone"` marks a piece the
  control already hides below `sm` by itself;
- from `sm` up a folded row gets a "More controls" button that opens the whole
  control in a popover;
- on a phone every row is folded and the row's sheet leads with the whole control.

A new inline control wider than about 9rem marks what may fold. Never widen the
bound for one type, and never hide a piece without the mark: it would be
unreachable from the row.

**Row controls use the row's type size.** Inline state labels, readouts and
buttons in a table row are `text-xs`; a row button is `Button size="xs"`
(`h-6`). `text-sm` and `font-semibold` belong to cards and panels, not rows.

The secondary lines in the same cell (`#id · stableId`, "Under: <parent>") are
`truncate` too: a full name above an ellipsised parent badge reads as a rendering
bug. `overflow-hidden` on the cell keeps a squeeze clipping instead
of overlapping the controls cell.

Test the DECISION, not the class string. `lib/tailwind-variants.ts` gives
`hasUnconditionalClass` / `hasVariantClass`, so an assertion reads "the name
column is not pinned at every width" instead of freezing a `className` — see
"Frozen-string tests have an expiry date" below for why the literal form goes bad.

## Frozen-string tests have an expiry date

`dialog-placement.test.tsx` asserts the dialog's center class set byte-for-byte. It
was written to guard one migration — adding a `placement` prop must not change the
existing output — and that migration landed long ago. What it guards now is
accidental churn, which is still worth guarding.

But a frozen literal cannot tell a deliberate change from an accidental one. When
`[&:not([open])]:hidden` was added to the primitive and the literal was not, the
result was two permanently red tests whose failure read as unrelated breakage. If
you write one of these, say in the file what it guards *now* and that the literal
moves in the same commit as any intentional change.

## Confirmation copy

Say what will happen, in one sentence. Do not explain the subsystem.

> Install `{{pkg}}@{{version}}` on "{{node}}" and restart to apply.

Not a paragraph about how updates work. And never describe a safety net that does
not exist — the update confirm promised an automatic rollback for a while after
[D17](../decisions/adr-0017.md) removed it.

When a server capability is removed, remove the UI that consumed it. Dead controls
are worse than absent ones: they tell the operator a feature exists.

## Destructive actions: confirm, then a loader until it settles

Every delete / remove / uninstall / purge / revoke goes through ONE of two paths,
so it never reads as "done" while the work is still running:

- **Inside a `DataTable`:** the table owns the row. A column's
  `render(row, index, table)` calls `table.destructive(row, { title, message,
  confirmLabel, run })`. The confirm closes, the row is dimmed and `aria-busy`
  until `run` settles, a failure leaves the row tinted with the message and goes
  to the table's `onRowActionError` (a toast). A page never wires `rowState` or
  `useRowOperations` by hand. A wrapper column re-typed onto another row type
  forwards with `forwardRowApi(table, outerRow)`.
- **Outside a table** (a detail page, an editor, a card): `useConfirm()({ …,
  action })` or `useDestructiveAction({ title, description, confirmLabel,
  action })` (renders `ConfirmActionDialog`), or `ConfirmActionButton`. The
  dialog stays open with a spinner until `action` settles and shows a failure
  inside itself. `action` must return the real work's promise.

`confirm()` without `action` closes at once and leaves the caller with no
loader; a new `confirm(…)` followed by `.mutate(…)` is refused by
`scripts/check-destructive-through-primitive.ts`. Files not migrated yet are
listed in `scripts/destructive-through-primitive-baseline.json`, which only
shrinks. (`DeviceTable` rows use `useDeviceRemoval`, the same pending row in
that layout.)

## Keyboard shortcuts (`useHotkey`)

Shortcuts go through the library's hotkey registry, never a page-local
`keydown` listener. `HotkeyProvider` sits at the app root (admin-ui `App`, the
`mountAddonPage` dev shell); an addon page is host-provided, so it already has
it. `useHotkey('mod+f', handler, { scope?, enabled?, preventDefault?, allowInInput? })`
takes a typed combo (`HotkeyCombo`); `mod` is Command on macOS and Ctrl
elsewhere. The newest binding wins, and a `HotkeyScope` stacks above the page —
`DialogContent` pushes a modal one while open, so a dialog's bindings beat the
page's and nothing below a modal scope fires. A handler that returns `false`
declines: nothing is prevented and the browser keeps its shortcut. Events while
composing (IME) are ignored, and plain keys are ignored while typing in a field
(`mod+…` combos still fire).

**Search fields register themselves.** `Input type="search"` (or `searchHotkey`,
`searchHotkey={false}` to opt out) and the library's filter bars bind ⌘F / Ctrl+F
and ⌘K / Ctrl+K to focus and select the field. A raw search `<input>` calls
`useSearchFieldHotkey(ref)`. When no field is registered, or the field is hidden,
the browser's find runs as usual. To add a new global shortcut, extend the
`HotkeyKey` union and bind it with `useHotkey`.
