/**
 * form-grid — the ONE place a form's column grid and field spans are decided.
 *
 * Both schema renderers (ui-library `ConfigFormBuilder` and admin-ui
 * `FormBuilder`) and every span site in `config-form-field.tsx` call this
 * module, so a change to the tiers lands everywhere at once.
 *
 * The grid follows the width of its own container (`@container` on each
 * section), never the viewport: the same schema is drawn in a full page, a
 * split device pane and a dialog. A section's `columns` is a MAXIMUM; unset
 * means "as many tracks as the width earns":
 *
 *   container width   <480   480-879   880-1319   >=1320
 *   unset             1      2         3          4
 *   columns: 2        1      2         2          2
 *   columns: 3        1      2         3          3
 *   columns: 4        1      2         2 (to 1139) 4 from 1140
 *   columns: 1        1      1         1          1   (capped at max-w-3xl)
 *
 * Class strings stay LITERAL in this file: the Tailwind scan
 * (`@source "../../ui-library/src"`) only emits classes it can read.
 */

import { createContext, useContext, type Context } from 'react'

/** A section's declared maximum. `undefined` = automatic. */
export type FormColumns = 1 | 2 | 3 | 4 | undefined

/** Container widths (px) where an automatic grid gains a track. */
export const FORM_GRID_TIERS = [480, 880, 1320] as const

/** Gap between fields — shared so both renderers agree. */
export const FORM_GRID_GAP = 'gap-x-3 gap-y-2.5' as const

/** Vertical rhythm between the sections of one form. */
export const FORM_SECTIONS_GAP = 'space-y-4' as const

/** Section/field helper text: a readable measure, never the full line. */
export const FORM_DESCRIPTION_MEASURE = 'max-w-prose' as const

/**
 * Tracks the grid has at a container width. Mirrors {@link formGridClass}
 * exactly; the spec parses the classes and checks both agree.
 */
export function formTracks(columns: FormColumns, containerWidth: number): number {
  if (columns === 1 || containerWidth < 480) return 1
  if (columns === 2) return 2
  if (columns === 3) return containerWidth >= 880 ? 3 : 2
  if (columns === 4) return containerWidth >= 1140 ? 4 : 2
  if (containerWidth >= 1320) return 4
  return containerWidth >= 880 ? 3 : 2
}

/**
 * The section grid's column classes. A one-column grid also gets
 * `max-w-3xl` so a lone column never stretches inputs across a wide page.
 */
export function formGridClass(columns: FormColumns): string {
  // i18n-ignore-start: Tailwind class lists
  if (columns === 1) return 'grid-cols-1 max-w-3xl'
  if (columns === 2) return 'grid-cols-1 @[480px]:grid-cols-2'
  if (columns === 3) return 'grid-cols-1 @[480px]:grid-cols-2 @[880px]:grid-cols-3'
  if (columns === 4) return 'grid-cols-1 @[480px]:grid-cols-2 @[1140px]:grid-cols-4'
  return 'grid-cols-1 @[480px]:grid-cols-2 @[880px]:grid-cols-3 @[1320px]:grid-cols-4'
  // i18n-ignore-end
}

/** Grid + gap, the full className of a section's field grid. */
export function formGridClassWithGap(columns: FormColumns): string {
  return `grid ${formGridClass(columns)} ${FORM_GRID_GAP}` // i18n-ignore: CSS value, not text
}

/**
 * A field's column span, clamped to the tracks its grid really has at each
 * tier. Below 480px the grid is one column and every span is `col-span-1`: a
 * raw `col-span-2` there forces an implicit auto-sized column that siblings
 * collapse into. `span >= 4` means "the whole row" at every tier.
 */
export function formSpanClass(span: number | undefined, columns: FormColumns): string {
  if (span === undefined || span <= 1 || columns === 1) return 'col-span-1'
  if (span >= 4) return 'col-span-full'
  // i18n-ignore-start: Tailwind class lists
  if (columns === 2) return 'col-span-1 @[480px]:col-span-2'
  if (columns === 3) {
    return span === 2
      ? 'col-span-1 @[480px]:col-span-2'
      : 'col-span-1 @[480px]:col-span-2 @[880px]:col-span-3'
  }
  if (columns === 4) {
    return span === 2
      ? 'col-span-1 @[480px]:col-span-2'
      : 'col-span-1 @[480px]:col-span-2 @[1140px]:col-span-3'
  }
  return span === 2
    ? 'col-span-1 @[480px]:col-span-2'
    : 'col-span-1 @[480px]:col-span-2 @[880px]:col-span-3'
  // i18n-ignore-end
}

/** Field kinds that need the whole row (content is wide or self-framed). */
const FULL_ROW_TYPES: ReadonlySet<string> = new Set([
  'textarea',
  'tags',
  'multiselect',
  'device-multiselect',
  'node-multiselect',
  'notification-target-multiselect',
  'time-window',
  'widget',
  'group',
  'sub-tabs',
])

/**
 * The span a field gets: its own `span` when set (an explicit `1` on a
 * textarea wins), else the whole row for a full-row kind, else one track.
 */
export function fieldSpan(field: {
  readonly type: string
  readonly span?: number
}): number | undefined {
  if (field.span !== undefined) return field.span
  return FULL_ROW_TYPES.has(field.type) ? 4 : undefined
}

/**
 * The enclosing section's `columns`, so a field's span is clamped to its own
 * grid. Provided by each renderer around the section grid.
 */
export const FormColumnsContext: Context<FormColumns> = createContext<FormColumns>(undefined)

export function useFormColumns(): FormColumns {
  return useContext(FormColumnsContext)
}
