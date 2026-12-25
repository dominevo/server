/**
 * Device-mode column model: a fixed catalog, a per-context subset matrix,
 * a responsive priority, and a priority-derived breakpoint mapping. Each
 * consumer declares its `TableContext`; the table renders only the columns
 * that context enables, in catalog order, hiding the optional ones as the
 * viewport narrows.
 *
 * The catalog is intentionally device-mode only. Generic-mode (integration
 * rows) keeps its own `DataColumn[]` defs — reconciled in a later phase.
 *
 * ── Responsive convention (single source of truth) ────────────────────────
 *   LOWER priority number = MORE important = hidden at a NARROWER width (kept
 *   longest). So as the viewport shrinks the HIGHEST-priority-number column
 *   drops first.
 *
 *     name           (0) — never hidden; pinned left from `md` up (see
 *                          `NAME_COLUMN_PIN_CLASS`), flexible and shown in
 *                          full below it
 *     previewActions (1) — never hidden; carries the live control + status dot
 *     icon           (2) — integration badge; rendered INSIDE the name cell,
 *                          not a standalone column, so it has no breakpoint
 *     type           (3) — optional; hidden below `lg` (icon + translated name)
 *     integration    (4) — optional; hidden below `xl` (the INSTANCE name)
 *     manufacturer   (5) — optional; hidden below `xl` (drops FIRST,
 *                          wide-screen-only hardware/identity column)
 *
 *   `COLUMN_BREAKPOINT_CLASS` derives ONE Tailwind visibility class per id and
 *   is the single source used by BOTH the `<th>` and the `<td>`, so a hidden
 *   column folds header + cell in lock-step. The drop order is therefore:
 *   `manufacturer` and `integration` first (below `xl`), then `type` (below
 *   `lg`) — matching the priority numbers above.
 */

/** Fixed device-mode column catalog, in render order. `name` is always first.
 *  `manufacturer` sits after `type` — a wide-screen-only hardware/identity
 *  column (manufacturer · model, full metadata in a tooltip). `integration`
 *  is the integration INSTANCE the device belongs to ("Casa"), not the addon. */
export const DEVICE_COLUMNS = [
  'name',
  'icon',
  'type',
  'integration',
  'manufacturer',
  'previewActions',
] as const

export type DeviceColumnId = (typeof DEVICE_COLUMNS)[number]

/**
 * The places a device table is rendered; each declares its column subset.
 *
 * Device-detail CHILDREN are deliberately NOT a table context: they render as
 * a stack of `<DeviceItem variant="minimal">` cards (see `ChildrenList`), not
 * through this table, so no `device-children` context exists.
 */
export type TableContext = 'devices' | 'integration-detail'

/**
 * Per-context column sets — the approved matrix (device mode). `name` always
 * first. `icon` (integration badge) only where devices from multiple
 * integrations mix (the all-devices page); `type` only there too.
 */
const CONTEXT_COLUMNS = {
  devices: ['name', 'icon', 'type', 'integration', 'manufacturer', 'previewActions'],
  'integration-detail': ['name', 'manufacturer', 'previewActions'],
} satisfies Record<TableContext, readonly DeviceColumnId[]>

export function columnsForContext(ctx: TableContext): readonly DeviceColumnId[] {
  return CONTEXT_COLUMNS[ctx]
}

/**
 * Lower number = higher priority (kept longest as width shrinks). `name` = 0
 * (never dropped); `previewActions` = 1 (always visible). The optional
 * columns drop in REVERSE priority order as width shrinks — highest number
 * hides first. `icon` is a name-cell badge, not a standalone column. See
 * `COLUMN_BREAKPOINT_CLASS` for the derived classes.
 */
export const COLUMN_PRIORITY: Record<DeviceColumnId, number> = {
  name: 0,
  previewActions: 1,
  icon: 2,
  type: 3,
  integration: 4,
  // Highest number → drops FIRST as width shrinks. The hardware column is
  // wide-screen-only (visible from `xl` up), so it's the least important and
  // folds away before `type`.
  manufacturer: 5,
}

/**
 * Priority-derived Tailwind visibility class per column. Used by BOTH the
 * `<th>` and the `<td>` (single source → header + cell stay in lock-step).
 *
 *   - `name` / `previewActions`: empty string — never hidden (always visible).
 *   - `icon`: empty string — rendered inside the name cell, no standalone cell.
 *   - `type`: `hidden lg:table-cell` — visible only from `lg` up.
 *   - `integration`, `manufacturer`: `hidden xl:table-cell` — visible only from
 *     `xl` up (drop first).
 *
 * Drop order as the viewport narrows therefore follows the priority numbers:
 * `manufacturer` (5) and `integration` (4) disappear below `xl`, then `type`
 * (3) below `lg`. Below `lg` the type survives as its icon in the name cell.
 */
export const COLUMN_BREAKPOINT_CLASS: Record<DeviceColumnId, string> = {
  name: '',
  previewActions: '',
  icon: '',
  type: 'hidden lg:table-cell',
  integration: 'hidden xl:table-cell',
  // Wide-screen-only: visible from `xl` up. Drops earliest (highest priority
  // number), so on narrower viewports the hardware identity column folds away
  // before `type` — it's the widest, least-critical column.
  manufacturer: 'hidden xl:table-cell',
}

/**
 * ── The NAME column pin ───────────────────────────────────────────────────
 *
 * A sticky first column earns its keep only where the remaining columns still
 * fit BESIDE it. Below `lg` every optional column is folded away, the table is
 * NAME + the controls cell and it does not scroll sideways at all (see below),
 * so there is nothing to pin against. The pin stays at `md`, where the fixed
 * name width starts, so a table that does overflow keeps the name in view.
 */
export const NAME_COLUMN_PIN_BREAKPOINT = 'md' as const

/** Pin classes for the NAME `<th>`/`<td>` — never unconditional. */
export const NAME_COLUMN_PIN_CLASS = 'md:sticky md:left-0 md:z-[1]' as const

/**
 * ── Below `md`: a row is its name, its main control and its dot ───────────
 *
 * On a phone the table is NAME + the controls cell and NEVER scrolls sideways.
 * NAME is the flexible column (`w-full`): it takes what the controls leave and
 * shows the device name in FULL, wrapping to a second line when it must — a
 * name is never cut (`DeviceItemHeader fullNameBelowMd`). The controls cell is
 * one nowrap line holding the row's ONE main control and the status dot; the
 * row's other actions live in the kebab menu (the phone bottom sheet), so the
 * cell stays narrow enough for the name to keep a readable width
 * (`min-w-[6.5rem]` is the floor, `CONTROLS_CELL_MAX_CLASS` the cell's bound).
 *
 * From `md` up the fixed `w-64` width, the one-line truncated name, the pin
 * and the inline actions return.
 */
export const NAME_COLUMN_TRUNCATE_BREAKPOINT = 'md' as const

/**
 * NAME column width: flexible below `md` (see above), a fixed capped width from
 * `md` up ([D43]). One constant for the `<th>` and the `<td>`, so they cannot drift.
 */
export const NAME_COLUMN_WIDTH_CLASS = 'w-full min-w-[6.5rem] md:w-64 md:max-w-[16rem]' as const

/**
 * ── The controls cell: one line, one bound ────────────────────────────────
 *
 * The table sizes this column to its widest cell, so one long control (a dimmer,
 * a fan with speed and mode) would take its width from every row's name. The
 * cell therefore has ONE maximum width, the same for every device type, and what
 * does not fit folds inside it (`FleetControlsBound`): it never wraps, never
 * grows the column and never scrolls the page.
 */
export const CONTROLS_CELL_MAX_CLASS = 'max-w-[9rem] sm:max-w-[17rem] xl:max-w-[19rem]' as const

/**
 * What a folded row hides. A control marks its secondary pieces `data-row-fold`
 * (the slider beside a switch, the mode list beside a thermostat's steps); the
 * unmarked rest is the row's main control.
 */
export const ROW_FOLD_CLASS = '[&_[data-row-fold]]:hidden' as const

/**
 * Pieces a control hides on a phone wherever its row is drawn (`data-row-fold="phone"`).
 * The phone sheet shows the whole control, so it brings them back, on a second
 * line when the control is wider than the sheet.
 */
export const SHEET_WHOLE_CONTROL_CLASS =
  '[&_[data-row-fold=phone]]:inline-flex [&_:has(>[data-row-fold])]:flex-wrap [&_:has(>[data-row-fold])]:justify-end' as const
