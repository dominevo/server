---
title: The base Shell app — one standard for addon-shipped viewer apps
status: proposed; operator decisions of 2026-12-06 applied, for review
date: 2026-12-06
covers:
  - packages/ui-library/src/composites/data-table.tsx
  - packages/addon-post-analysis/src/rn-app/nc-model.ts
---

# The base Shell app

> **Why this doc exists.** Four addons ship a React Native app into the viewer
> Shell (Notifications, Homematic, Zigbee, Media). Each grew its own tab bar,
> buttons, cards, sheets and tokens; only two of them use the shared table. This
> page is the one standard they converge on: navigation, screen anatomy, the
> table, forms, states, icons, i18n, and the kit API that carries it. Evidence
> for every "today" statement is in the companion analysis
> (`shell-app-standard-analysis.md`, same scratchpad).

The operator's decisions of 2026-12-06 are recorded in section 1 and folded into
the sections they touch. Items marked **recommended, to confirm at review** are
the coordinator's proposals, not yet decided; everything else is a proposal. Kit signatures are sketches for the
implementer, not final names. Nothing here was built or measured on a device.

---

## 1. Decisions already taken

| # | Decision |
| --- | --- |
| 1 | An app has **at most 4 sections plus one Settings entry**; Settings is provided by the standard, not written by the app, and is shown **only when the app has something to show for that user**. |
| 2 | Sections are switched with the **viewer's bottom selector**, not tabs; on wide layouts (≥ 720 px) the same sections are a **side list**. |
| 3 | Notifications sections, in order: **History · Rules · Targets · Snooze** (+ Settings). |
| 4 | Rules is **one table** with a Kind filter and a kind icon per row (events, timelapse and summary rules together). |
| 5 | The rule editor is a **pushed full screen with Back**, not a sheet. |
| 6 | An admin sees **global rules in the same table**; everyone else sees only their own. |
| 7 | Row actions: **only the switch** on the row; Delete and Duplicate live in a `⋯` menu and in the editor. |
| 8 | Host API **3 → 4** is approved for the new kit exports. |
| 9 | A table is a **table on the phone too** (section 5). |
| 10 | The shared form model lives in **`@dominevo/ui-library/headless`**, with a `fieldType → component` registry per client. The admin UI layout is untouched. |
| 11 | The Shell keeps its own Notifications app; the admin UI keeps its pages. |
| 12 | **Single-section app**: no bar; Settings, when it has content, is a **toolbar action**. Zigbee has three sections (Devices · Pairing · Network) and uses the kit's `AppSections`. |
| 13 | **Tables show real columns from 720 px**; the 720 px content cap is lifted for tables. |
| 14 | **Homematic** sections: Overview · Devices · Automations · Groups (+ Settings when non-empty); see 2.3. |
| 15 | *Recommended, to confirm at review:* a rule row shows target badges only on wide layouts (the phone shows a target count); duplicating someone else's rule makes a copy owned by the person duplicating; Snooze is one table with a State filter. |

## 2. Navigation

### 2.1 Rules

- **1 section** → no selector; Settings, when it has content, is a toolbar action.
- **2–4 sections** → `AppSections` (the bottom selector; a side list from 720 px). Never an underline tab
  bar, never chips used as tabs (a chip means "filter").
- **More than 4** is not allowed: regroup (see 2.3). A fifth destination is
  either Settings or an action inside a section.
- **Inside a section**, 2–3 views of the same subject use a `SegmentedControl`
  under the toolbar (Homematic "Automations": Programs | Links). A segmented
  control never changes the app's section.
- **Settings**, when the user has something to show in it, is always the last entry and is drawn by the standard (2.2).
- The selector is shown on section roots only. A pushed screen (editor, detail)
  hides it and shows Back in its toolbar. The hardware / browser Back pops the
  pushed screen first, then leaves the app (`useHostBack`).
- The active section and an open record are restorable: the kit keeps them in the
  app's route state so a reload or a deep link returns to the same place.

### 2.2 Kit API — `AppSections`

```ts
interface KitAppSection {
  readonly id: string
  readonly label: string            // already translated
  readonly icon: KitIconName        // required: a section without an icon is refused in dev
  readonly badge?: boolean | number // unread / attention
  readonly render: () => ReactElement
}

interface KitAppSettings {
  /** Addon settings drawn from the hub's schema (admin only; `SettingsSchemaForm`). */
  readonly schema?: { addonId: string; cap: string; sectionIds?: readonly string[] }
  /** App-specific rows above the schema form (a hub/network picker, per-user preferences). */
  readonly render?: () => ReactElement
}

interface AppSectionsProps {
  readonly sections: readonly KitAppSection[]   // 1..4, order = bar order
  readonly initial?: string
  readonly settings?: KitAppSettings
  readonly onChange?: (id: string) => void
}
function AppSections(props: AppSectionsProps): ReactElement
/** For a pushed screen: hide the selector while mounted, restore on unmount. */
function useAppSectionsHidden(hidden: boolean): void
```

Behaviour:

- Draws the viewer's own `BottomNavBar` (same glass pill, icon + label, same
  metrics and safe-area handling) and reserves its footprint so content and a
  table's last row are never under it.
- More than 4 sections, a missing icon or a duplicate id throws in development
  and logs + truncates in production.
- **Settings** entry: appended automatically, and **only when the app has
  something to show for this user**. It renders `settings.render` (if any), then
  `SettingsSchemaForm` for `settings.schema` when `useKitIsAdmin()` is true. A
  user with neither (a non-admin and no `render`) gets no Settings entry at all:
  a control that leads nowhere is not rendered (decided 2026-12-06).
- One section → no bar at all. Settings, when it has content, is then a toolbar
  action (`ScreenToolbar`, labelled Settings) rather than a bar entry.
- On a wide layout (the web rail / tablet, ≥ 720 px) the sections are drawn as a
  **side list** by the kit instead of the bottom bar; the app does not know
  (decided 2026-12-06).

### 2.3 Section maps

| App | Sections (bar order) | Notes |
| --- | --- | --- |
| Notifications | History · Rules · Targets · Snooze | Decided. "Targets" replaces the label "My devices". |
| Homematic | Overview · Devices · Automations · Groups (+ Settings when non-empty) | Decided, below. |
| Zigbee | Devices · Pairing · Network | The kit's `AppSections`; Settings, when it has content, is a toolbar action. |
| Media | Home · Series · Movies | Its floating capsule becomes `AppSections`; Search stays a toolbar action; its settings screen becomes the Settings entry. |

**Homematic (decided):** Overview · Devices · Automations · Groups, plus Settings
when it has content.

| Section | Holds | How |
| --- | --- | --- |
| Overview | Overview | unchanged content, moved onto kit rows |
| Devices | Devices | the devices table gets a Room filter and a Room column; Pairing is the toolbar `+` action and opens a pushed "Add device" screen |
| Automations | Programs, Links | a segmented control, Programs or Links, each a table |
| Groups | Rooms, Heating | a segmented control, Rooms or Heating; Rooms keeps rename and assign, Heating keeps its scope |
| Settings (when non-empty) | the hub picker shown at the top today, connection state | `settings.render` |

Reasoning: Rooms and Heating are both groupings of devices, so they share one
section under a segmented control. Pairing is how a device is added, not a
destination of its own, so it is the `+` action. Programs and Links are both
"something happens when…", so they share Automations.

## 3. Screen anatomy

Top to bottom, every screen:

1. **Shell bar** — constant, the host's: app name, reload. Not the app's.
2. **`ScreenToolbar`** — the screen's own bar, pinned above the scrolling content.
3. **Segmented control** — optional, section-internal views.
4. **Content** — exactly one of: a `DataList` (it owns the scroll), a form
   (`ScrollView` of `Section`s), or a state (`EmptyState`).
5. **Footer bar** — forms only: Discard / Save, pinned.
6. **Section selector** — the bottom selector, or the side list on wide layouts; section roots only.

### 3.1 `ScreenToolbar` anatomy

```
[‹]  Title                                         [search?] [+] [⋯]
     subtitle (count, scope, or the parent's name)
```

- `onBack` present = pushed screen; absent = section root.
- **Title**: the section name on a root; the record's name on a detail/editor
  (the rule name, falling back to "New rule").
- **Subtitle**: one quiet line — "12 rules · 3 off", or the kind of the record.
- **Actions**: at most **two visible** icon actions, the primary create action
  (`plus`) last-but-one, everything else behind `⋯`. An action is an icon with
  a spoken label; no text buttons in the toolbar.
- `useKitShellHeader` is deprecated since API 3 and is not used by a
  standard app.
- Search lives in the table header (section 5), not in the toolbar, except on
  a screen without a table (Media).

## 4. Records: row → detail → editor

- **Tap a row** → open the record: a `SheetModal` for a short form (a notifier,
  a snooze, a Zigbee node), a **pushed screen** when the record has sub-pages or
  a long form (rule, timelapse, summary, a Homematic device).
- **Row controls**: at most one instant control per row (a switch), and it
  never triggers the row tap.
- **Row menu `⋯`**: Duplicate, Delete, and record-specific actions (Test for a
  notifier). The same actions are in the editor's toolbar `⋯`. Delete always
  confirms through `useConfirm`, naming the record. Duplicating someone else's rule makes a copy owned by the person duplicating (recommended, to confirm at review).
- **No inline text buttons in a row**, no per-row "Edit": the tap is Edit.
- An instant switch is optimistic: it flips at once, rolls back and raises
  `useNotice` if the hub refuses. The row does not move (5.4).
- A read-only record (a global rule for a non-admin does not appear at all —
  decision 6; a `mixed`-kind rule does) opens with no Save and a one-line reason.

## 5. The table

### 5.1 How the admin UI does it today (read from code)

`packages/ui-library/src/composites/data-table.tsx`, decisions D862 as amended
by D1091 (`docs/decisions/adr-1091-on-a-phone-a-table-folds-by-column-role-and-never-scrolls-sideways.md`, `docs/ui/admin-patterns.md` § "Tables on
a phone"):

- Under 640 px the table **stays a table, does not scroll sideways and is never
  turned into cards**. Every `DataColumn` must declare a phone role
  (`mobile: 'primary' | 'keep' | 'detail' | 'sheet' | 'hidden'`,
  `data-table.tsx:176-195`; a guard, `scripts/check-table-mobile-roles.ts`,
  refuses a column without one).
- `primary`: exactly one, takes the free width, may wrap (`:333-334`).
  `keep`: at most three, stay beside it on one line (a status, the main
  control, the actions trigger). `detail`: folded into ONE muted, truncated
  second line under the primary value. `sheet`: columns holding an input are
  listed in a bottom sheet a row tap opens. `hidden`: not mounted.
- The fold is done in markup (`useIsPhone()`), not with CSS-hidden duplicates.
- Rows are at most 64 px on a phone; the header is pinned when the body scrolls
  (`maxBodyHeight`). From 640 px up: ordinary columns, `overflow-x-auto` only
  for a table wider than its container.
- `InstancesTable` is a composite over the same `DataTable`.

So the admin UI answers "priority columns": yes (roles); "horizontal scroll":
no on a phone; "card fallback": explicitly rejected; "sticky first column":
not needed because nothing scrolls sideways.

### 5.2 What the outside guidance says

- **Nielsen Norman Group, "Mobile Tables"**: keep labels in view ("sticky column
  headers help users know what they are looking at"); if a table scrolls
  sideways, lock the leftmost column and signal the hidden part with cut-off
  elements; columns must be legible without zoom; let users choose which data
  they see; rotating the phone is a last resort.
  <https://www.nngroup.com/articles/mobile-tables/>
- **Material Design, data tables**: baseline row 52 dp, header row 56 dp,
  column sorting as a standard interaction (figures as returned by search from
  <https://material.io/components/data-tables>; the page itself did not render
  for a direct read).
- **Carbon Design System, data table**: row/header heights 24/32/40/48/64 px
  with the header matching the rows; a toolbar for search and global actions
  with the surplus in an overflow menu; a **per-row overflow menu** for row
  actions, inline icon buttons only when there are fewer than three, and always
  visible on touch devices; expandable rows or a dedicated page for the rest.
  <https://carbondesignsystem.com/components/data-table/usage/>
- **Smashing Magazine / Morningstar design system** (search summaries): start a
  mobile table from two columns and let the user reach the rest; consider
  user-chosen columns.
  <https://smashingmagazine.com/2022/12/accessible-front-end-patterns-responsive-tables-part1>,
  <https://designsystem.morningstar.com/legacy/v/2.34.0/ux-patterns/responsive-data-tables.html>
- **Apple HIG (lists and tables)** and **Material 3 touch targets**: the pages
  did not render for a direct read. The commonly cited minimums — 44 pt and
  48 dp — are used below as constraints and should be re-checked against the
  live pages before this doc is accepted.
  <https://developer.apple.com/design/human-interface-guidelines/lists-and-tables>

### 5.3 The phone table (proposal)

Adopt the admin UI's role fold in the viewer kit, so one rule covers both
clients and one `TableDefinition` can drive both.

```
┌──────────────────────────────────────────────────────────┐
│ [ search…                              ] [⇅ Name ↑]      │  pinned
│ [Kind ▾] [State ▾] [Target ▾] [Mine|All]  … [Clear]      │  pinned, scrolls sideways
├──────────────────────────────────────────────────────────┤
│ NAME ↑                               ON        ·         │  pinned column header
├──────────────────────────────────────────────────────────┤
│ [icon] Front door person                 [switch]  [⋯]   │
│        Detection · 2 cameras · person                    │
├──────────────────────────────────────────────────────────┤
│ [icon] Night summary                     [switch]  [⋯]   │
│        Summary · every day 07:00                         │
└──────────────────────────────────────────────────────────┘
  12 of 31 · sorted by Name
```

- **Columns that survive on a phone**: the `primary` column (leading icon or
  thumbnail + the name, full width, up to two lines) and **at most two `keep`
  columns** plus the `⋯` trigger — three trailing cells is the admin limit, and
  at 390 px two controls plus `⋯` is what fits beside a readable name.
  `detail` columns fold into the one muted second line, in column order,
  separated by " · ". `hidden` columns are reachable through sort, filter and
  the record screen only.
- **Column header row**: yes, pinned. It labels the primary and kept columns
  (a kept column that cannot fit a word shows an icon with a spoken label, as
  the admin does). Tapping a sortable header cycles asc → desc → default. This
  is what makes it a table rather than a list; NN/g's sticky-header advice.
- **Sort**: header tap for visible columns, plus the sort button beside search
  (opens the sheet of ALL sortable columns, including folded and hidden ones).
  The footer always states the current sort.
- **Search**: first line of the pinned header, always visible on a table with
  more than ~8 rows; debounced; searches the definition's `searchFields`.
- **Filters**: one chip row under search; a filter with more than six options
  is one chip opening a sheet (existing `DataList` behaviour); active filters
  first, then Clear. Counts on options.
- **No sideways scroll, no sticky first column**: with the fold there is nothing
  to scroll, so the identity and its control are never on opposite sides of a
  scroll (the failure D1091 records). A sticky first column would only be
  needed for a comparison grid, which no Shell app has.
- **Row height**: minimum 52 (Material baseline; above the 44 pt / 48 dp
  touch minimums), two-line rows 60–64, never more than 64 (D1091). One
  density; no compact mode.
- **Tap targets**: the whole row is the open target; the switch and `⋯` each
  get a 44×44 hit area with at least 8 between them; the `⋯` menu is an
  anchored menu on wide layouts and a sheet on the phone.
- **Wide layout (≥ 720)**: `mode="auto"` switches to real columns — `detail`
  and `hidden`-on-phone columns become ordinary columns with their own headers,
  the row is one line of 52. The 720 cap on content width is lifted for a
  columns table (decided 2026-12-06).
- **Not chosen**: horizontal scroll with a locked first column (hides the
  control; rejected by D1091 for the admin), card fallback (rejected by D862),
  user-picked columns (worth revisiting for the wide layout only).

### 5.4 Ordering is stable

- The default sort is the definition's `defaultSort`, which for record tables is
  **name ascending**. State (on/off) is a filter and an optional sort the user
  picks; it is never part of the default order.
- Every comparison ends with a tie-break on the row key, so equal rows never
  swap between renders or refetches.
- A row whose sort key changes because of an action taken IN the table (a
  switch while sorted by state) keeps its position until the user changes
  sort, filter or search, or leaves the screen: the table sorts on a snapshot
  of the keys taken at the last user-driven reorder.
- This replaces the enabled-first order that makes Notifications rows jump
  today (`nc-model.ts:87-93`).

### 5.5 Kit API — `DataList` additions (host API 4)

```ts
// @dominevo/ui-library/headless — TableColumn gains the admin's phone role
interface TableColumn<Row> {
  …existing: id, label, labelKey, value, sortable, compare
  readonly mobile: 'primary' | 'keep' | 'detail' | 'sheet' | 'hidden'   // same vocabulary as DataColumn
  /** `detail`: the text this row contributes to the second line; absent = String(value(row)). */
  readonly text?: (row: Row) => string | null
}

// @dominevo/viewer-kit
interface DataListProps<Row> {
  …existing: table, sortColumns, renderRow, keyExtractor, searchPlaceholder, optionLabel, emptyText
  readonly mode?: 'auto' | 'rows' | 'columns'     // default 'auto': rows under 720, columns above
  readonly columns?: readonly KitColumn<Row>[]    // required for the header row / columns mode
  readonly state?: 'loading' | 'error' | 'ready'  // default 'ready'
  readonly error?: { readonly message: string; readonly onRetry?: () => void }
  readonly empty?: { readonly icon: KitIconName; readonly title: string; readonly body?: string;
                     readonly action?: { label: string; onPress: () => void } }
  readonly onEndReached?: () => void              // paged sources (History)
  readonly loadingMore?: boolean
  readonly groupBy?: { readonly key: (row: Row) => string; readonly label: (key: string) => string }
}

interface KitColumn<Row> {
  readonly id: string                             // matches TableColumn.id
  readonly width?: number | 'flex'
  readonly align?: 'start' | 'end'
  readonly headerIcon?: KitIconName               // a header that cannot fit a word
  readonly cell?: (row: Row) => ReactElement      // columns mode; absent = the column's text
}

interface DataListRowProps {
  …existing: title, subtitle, thumbnail, values, trailing, status, statusGlyph, statusLabel, onPress
  readonly titleLines?: 1 | 2
  /** One instant control; its press never reaches `onPress`. */
  readonly control?: { readonly kind: 'switch'; readonly value: boolean; readonly label: string;
                       readonly disabled?: boolean; readonly onChange: (next: boolean) => void }
  /** Small chips on the second line (targets, "Global"). At most three, then "+N". */
  readonly badges?: readonly { readonly label: string; readonly tone?: DataListStatusTone;
                               readonly icon?: KitIconName; readonly muted?: boolean }[]
  /** The `⋯` menu; absent = no trigger. */
  readonly menu?: readonly { readonly id: string; readonly label: string; readonly icon?: KitIconName;
                             readonly destructive?: boolean; readonly onPress: () => void }[]
  /** Drawn at reduced emphasis (a rule that is off). */
  readonly dimmed?: boolean
}
```

- Loading draws skeleton rows of the final row shape; error and empty are drawn
  by the list, so no app writes its own.
- The stable tie-break and the snapshot rule (5.4) are implemented in
  `deriveTableModel` / `useDataTable`, so the web `DataTable` gets them too.
- A guard, the twin of `check-table-mobile-roles`, refuses a `TableColumn`
  without `mobile`.

### 5.6 The Rules table

Rows: every rule the caller may see — event rules, timelapse and summary
together. Non-admins get their own rules; an admin also gets the global ones
(decision 6).

| Column | Phone role | Sort | Filter | Shows |
| --- | --- | --- | --- | --- |
| Name | `primary` | yes (default) | search | kind icon as the leading thumbnail, name in the title style (large, semibold, strongest text of the row, two lines max) |
| On | `keep` | optional | State: on / off | the switch (`control`) |
| ⋯ | `keep` | — | — | Duplicate, Delete |
| Kind | `detail` | yes | **Kind** (detection, sensor, sound, occupancy, system, timelapse, summary) | translated kind name |
| Scope | `detail` | — | Camera | "2 cameras · person, car", or the schedule for a timelapse/summary |
| Targets | `detail` on phone: a count only ("3 targets"); badges on wide layouts | — | Target | one badge per notifier with its kind icon, on wide layouts only (recommended, to confirm at review); the caller's own opted-out notifier is `muted` |
| Owner | `hidden` (admin only; a "Global" badge) | yes | Mine / Global (admin only) | whose rule it is |
| Last fired | `hidden` | yes | — | relative time; wide layout only |

- The per-notifier opt-out switches that sit on each card today move into the
  rule screen ("Notify me on…"), since a row carries one control.
- A rule that is off is `dimmed`; "On"/"Off" is never printed as text.
- Toolbar: title "Rules", subtitle "N rules · M off", `+` (opens the kind
  picker as the first page of the pushed editor).

Notifier (Targets) table, same anatomy: notifier-kind icon, name, subtitle
"Kind · used by N rules", status tone (on / off / last test failed), switch;
`⋯`: Test, Duplicate, Delete. History: status glyph, title, "rule · time",
filters Status / Rule / Target, paged (`onEndReached`), no control. Snooze:
one table with a State filter (Active, Past; recommended, to confirm at review), rows with "ends in…", `⋯` End now; `+` opens the
create sheet.

## 6. Forms and editors

### 6.1 Shape

- A form is `Section`s of kit rows: `ToggleRow`, `SelectRow`, `StepperRow`,
  a text row, `ChipMultiselect`, `SegmentedControl`, a picker row opening
  `PickerSheet`. No app-local inputs.
- Nothing is written until **Save**; **Discard** restores the stored values;
  leaving a dirty form asks through `useConfirm`. The pinned footer holds
  Discard and Save (Save disabled until dirty and not blocked).
- Problems are listed once at the top after the first Save attempt and marked
  on their rows; a hub refusal is shown verbatim.
- The rule editor is a pushed screen whose first page is the summary (one row
  per section with its one-line state and a chevron) and whose section pages
  are further pushes; Back returns to the summary, then to the table.

### 6.2 One form model, two renderers

Home: `packages/ui-library/src/headless/forms/` <!-- drift-ok: planned path, created by migration step 10 --> (bundled into a plugin exactly
as `useDataTable` already is; imported by the admin UI from the library).

```ts
type FormFieldType =
  | 'text' | 'multiline' | 'number' | 'number01' | 'toggle' | 'select' | 'multiSelect'
  | 'duration' | 'schedule' | 'timeWindow' | 'stringList'
  | 'deviceIdList' | 'deviceIdExcludeList' | 'zoneIdList' | 'zoneSelection' | 'polygonDraw'
  | 'template' | 'targets' | 'targetOverrides' | 'mediaPolicy' | 'snoozeButtons'
  | 'audio' | 'occupancy' | 'sensorTransition' | 'systemEvent' | 'plateMatcher' | 'scene' | …
  // one vocabulary with the hub's condition catalog field types

interface FormField<Form> {
  readonly key: string
  readonly type: FormFieldType
  readonly labelKey: string
  readonly hintKey?: string
  readonly visible?: (form: Form, ctx: FormContext) => boolean
  readonly bounds?: { readonly min?: number; readonly max?: number; readonly step?: number }
  readonly options?: (ctx: FormContext) => readonly { value: string; labelKey?: string; label?: string }[]
  readonly read: (form: Form) => unknown
  readonly write: (form: Form, value: unknown) => Form
}

interface FormSectionDef<Form> {
  readonly key: string
  readonly titleKey: string
  readonly icon: string
  readonly fields: (form: Form, ctx: FormContext) => readonly FormField<Form>[]
  readonly summary: (form: Form, ctx: FormContext) => { key: string; params?: Record<string, unknown> }
}

interface FormModel<Stored, Form, Input> {
  readonly empty: (ctx: FormContext) => Form
  readonly fromStored: (stored: Stored) => Form
  readonly toInput: (form: Form, ctx: FormContext) => Input
  readonly clears: (form: Form, ctx: FormContext) => readonly string[]
  readonly problems: (form: Form, ctx: FormContext) => readonly string[]
  readonly sections: (ctx: FormContext) => readonly FormSectionDef<Form>[]
}

// one model per page kind
export const ruleFormModel: (kind: NcRuleKind) => FormModel<NcViewerRule, NcRuleFormState, NcRuleInput>
export const timelapseFormModel: FormModel<…>
export const summaryFormModel: FormModel<…>
```

Renderers:

```ts
type FieldRenderer = (props: { field: FormField<unknown>; value: unknown;
                               onChange: (v: unknown) => void; ctx: FormContext;
                               problem?: string }) => ReactElement
type FieldRegistry = Readonly<Partial<Record<FormFieldType, FieldRenderer>>>
```

- **Viewer kit**: `FormSections({ model, form, onChange, registry? })` with a
  default RN registry (the kit's rows plus the notification field components,
  shared with `SettingsSchemaForm`'s fields).
- **Admin UI**: registers its existing field components once
  (`TemplateField`, `ScheduleField`, `OccupancyField`, …) and keeps its own
  page layout, tabs and dialogs — it consumes `model.sections()` and
  `model.toInput()` instead of `rule-form-state / parsers / save` and the
  timelapse / summary helpers.
- A field type a client has no renderer for is drawn as a read-only
  "not editable here" row naming the field; it is never dropped silently, and
  its stored value rides through a save untouched.
- Source of the model: the pure files in the Notifications app's `form/`
  directory (no React imports), moved with their specs. The condition part
  keeps coming from the hub's condition catalog.

## 7. States

| State | Drawn as | Rule |
| --- | --- | --- |
| Loading | skeleton rows / skeleton `Section`s of the final shape | never a single grey block, never a spinner on a list |
| Empty (answered with nothing) | `EmptyState`: icon, one sentence, the create action | only from a query that answered |
| Filtered to nothing | "No match" + Clear filters | distinct from empty |
| Error | `EmptyState tone="danger"`: what failed, the hub's message, Retry | a failed read is never an empty list |
| Partial (list answered, a side read failed) | the list, plus one inline notice row | never blocks the list |
| Not available on this hub | `EmptyState` naming what is missing | never a crash, never a blank |
| Write failed | `useNotice` with the hub's message; the control rolls back | never silent |

## 8. Icons

- An icon is an **id** resolved by the client (`KitIconName`); a text glyph
  (`›`, `−`) is never used as an icon.
- Mandatory icons: every section in the selector, every table row (thumbnail
  or kind glyph), every empty state, every toolbar action, every `⋯` item that
  is destructive.
- Kit catalog additions for API 4: chevrons (left, right, down), minus, the
  rule kinds (detection, sensor, sound, occupancy, system, timelapse, summary),
  the section icons (history, rules, targets, snooze, overview, devices,
  automations, heating, network), duplicate, test/send. Notifier-kind icons
  come from the notifier descriptor as an id.
- Each app declares its own rail icon in its app declaration; two apps must
  not share one.
- Status is colour + glyph or dot + a spoken label, never colour alone.

## 9. i18n

- Every user-facing string goes through the app's `t`, with a key in both
  English and Italian; a key-parity spec per app.
- No raw identifiers as labels (a notifier's kind id, a condition id): each has
  a label key, with the id only as the last-resort fallback.
- Dates, times and relative times are formatted with the app language from
  `useKitLanguage()`, never the platform default.
- Table definitions, section maps and form models store `labelKey`s; the
  component resolves them. Shared kit strings ("Search", "Sort", "Clear",
  "No match", "Retry", "Save", "Discard") are the kit's, translated once.
- No decision ids or subsystem names in user text.

## 10. What an app deletes when it adopts the standard

Its private `*Ui.tsx` (buttons, pills, chips, tab bar, cards, warning,
skeleton), its `SheetFrame`, its tokens file (use `useKitTheme()`), its local
copies of kit-shaped controls, its text glyphs, and its use of
`useKitShellHeader`. A guard (`check-rn-app-standard`) then refuses, under
`packages/*/src/rn-app/**`: `Pressable` / `TextInput` / `FlatList` imported
from `react-native` outside an allow-list, a local component named like a kit
one, a record list not rendered through `DataList`, and a `.tsx` with JSX and
no React import.

## 11. Migration — ordered steps

Each step is one implementer run. "Screens" = screenshots at phone 390×844 and
desktop 1440×900, dark and light, before and after, on the development hub with
a test user. Viewer-repo steps follow that repo's own gates.

| # | Step | Repo | Acceptance check | Screens |
| --- | --- | --- | --- | --- |
| 0 | Rule editor crash: React import in the 24 files; bundler refuses (or injects) a JSX file without a React binding | server | new build spec fails on the old bundler and passes; opening New rule → Detection and an existing rule renders the summary with no console error | editor summary, one section page |
| 1 | Stable order: name + key tie-break; snapshot rule in `deriveTableModel`; Notifications `sortRules` replaced | server | spec: toggling `enabled` leaves row indices unchanged; the old enabled-first spec is rewritten | none |
| 2 | Headless: `TableColumn.mobile` + `text`, guard for a column without a role | server | guard fails on a fixture without `mobile`; existing Homematic/Zigbee definitions updated and green | none |
| 3 | Kit API 4, part 1: `AppSections` (bottom bar, side list from 720 px; Settings entry only with content; hidden hook), catalog icons, exports of `SegmentedControl`, `StepperRow`, `ChipMultiselect`, `Button`, `Badge`, `AnchoredMenu`, `usePrompt`, a kit `SheetFrame` | viewer | contract spec lists the new exports; `HOST_API = 4`; an API-3 app still loads; host API doc updated | a fixture app with 4 sections + Settings |
| 4 | Kit API 4, part 2: `DataList` header row, `mode`, states, paging, grouping; `DataListRow` control, badges, menu, dimmed, title lines | viewer | specs: role fold (primary + ≤2 keep + ⋯), header-tap sort cycle, switch press does not open the row, loading/error/empty drawn by the list; row height ≤ 64 measured | fixture table: phone rows, wide columns, each state |
| 5 | Notifications shell: `AppSections` (History · Rules · Targets · Snooze), `ScreenToolbar`, root no longer a page scroll, `hostApi: 4` | server | four entries in order; an older viewer shows "update the app"; no `useKitShellHeader` left | each section root |
| 6 | Notifications Rules: one table (events + timelapse + summary), Kind/State/Target/Camera filters, admin Global rows, optimistic switch, `⋯` Duplicate/Delete | server | specs: one row per rule of every kind; non-admin never receives a global row; toggle keeps position; delete confirms by name | Rules: default, filtered by kind, empty, error; as admin and as a viewer user |
| 7 | Notifications rule editor as a pushed screen (kind picker → summary → section), selector hidden, opt-out switches moved in, Delete/Duplicate in its `⋯`, real admin verdict | server | Back order: section → summary → table; dirty-leave confirm; admin sees admin kinds | picker, summary, each section, read-only rule |
| 8 | Notifications Targets, History, Snooze (one table with a State filter) on `DataList`; notifier actions into `⋯` and the sheet; snooze create as a sheet | server | no record list outside `DataList`; History pages on scroll; Test result surfaced | three section roots + notifier sheet |
| 9 | Notifications clean-up: delete `NcUi`, `SheetFrame`, local `ui/*`, tokens; remaining English literals and locale-less dates | server | the adoption guard passes for this app; key-parity spec green | none (no visual change expected: compare) |
| 10 | Form model into `ui-library/headless/forms` (move the pure files + specs, no behaviour change); field descriptors per section for rule, timelapse, summary | server | moved specs green unchanged; a spec asserts every stored field of each kind is covered by a descriptor or explicitly listed as pass-through | none |
| 11 | Admin UI on the shared model: field registry, `rule-form-state/parsers/save` and the timelapse/summary helpers removed | server | round-trip spec: stored rule → form → input is identical before and after for a corpus of real rule shapes; admin layout pixel-compared | admin rule, timelapse, summary editors (unchanged) |
| 12 | RN field registry + `FormSections`; the Shell editors render from descriptors | viewer + server | same round-trip corpus through the RN path; unknown field type renders the read-only row | editor sections |
| 13 | Homematic: 4 sections per 2.3, Devices with the Room filter and column, Groups as Rooms / Heating, Automations as Programs / Links, Pairing as `+`, private UI deleted | server | adoption guard passes; every former tab's function reachable (checklist in the step brief) | each section + Add device |
| 14 | Zigbee: `ScreenToolbar`, kit buttons, table header row | server | adoption guard passes | network screen |
| 15 | Media: capsule → `AppSections`, settings → Settings entry, sheets → kit frame | server | adoption guard passes; player immersive mode unaffected | Home, Series, Settings |
| 16 | Guard `check-rn-app-standard` wired, `docs/ui/viewer.md` § "Shell app standard", host API doc, need → component table rows | server + viewer | guard fails on a seeded violation; docs check green | none |

Order constraints: 0 and 1 ship immediately and alone. 2–4 precede everything
visible. 5–9 are sequential. 10–12 touch different files from 5–9 and can run
beside them once 0 is in, but 12 lands after 7. 13–15 are independent of each
other after 4.

## 12. Open questions

Operator decisions of 2026-12-06 (Settings entry, wide layout side list,
single-section app, Homematic grouping, 720 px table cap) are no longer open and
are recorded in section 1. The three below remain open; each has a recommendation
to confirm at review.

1. Rules row: do target badges fit on the phone's second line beside
   "Kind · scope", or are targets wide-layout only? *Recommended, to confirm at
   review: badges on wide layouts only; the phone shows a target count (§5.6).*
2. Duplicate for a rule owned by someone else (admin duplicating a user's
   rule): whose rule is the copy? *Recommended, to confirm at review: the person
   duplicating owns the copy (§4).*
3. Snooze: Active | Past as a segmented control, or one table with a State
   filter (consistent with Rules)? *Recommended, to confirm at review: one table
   with a State filter (§5.6).*
