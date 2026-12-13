/**
 * The design gallery's data model (planning#1208).
 *
 * A gallery entry is one library component with its real variants. Every
 * variant gets ONE stable name — `Component / Axis=value, Axis=value` — that is
 * both the visible label and the `data-figma-name` of its frame, so a capture of
 * the page into Figma yields named layers that map onto Figma component
 * variants one to one.
 */
import type { ReactNode } from 'react'

/** One axis of a variant matrix: `Size` with `['sm', 'md']`. */
export type VariantAxes = Readonly<Record<string, readonly string[]>>

/** One concrete choice per axis. */
export type VariantChoice = Readonly<Record<string, string>>

export interface GalleryVariant {
  /** `Variant=primary, Size=md`: the axis=value pairs, in axis order. */
  readonly name: string
  readonly render: () => ReactNode
}

export interface GalleryEntry {
  /** The catalogue name of the component this block renders. */
  readonly component: string
  /** Other catalogue names this block draws as parts (a Dialog's header, body, footer). */
  readonly covers?: readonly string[]
  /** Why part of the component cannot be drawn statically, when something is left out. */
  readonly limit?: string
  /** The samples are wide (a table, a dialog, a page frame): one per row instead of a grid. */
  readonly wide?: boolean
  readonly variants: readonly GalleryVariant[]
}

/** The cross product of the axes, in axis order. */
export function expandAxes(axes: VariantAxes): readonly VariantChoice[] {
  return Object.entries(axes).reduce<readonly VariantChoice[]>(
    (acc, [axis, values]) =>
      acc.flatMap((prefix) => values.map((value) => ({ ...prefix, [axis]: value }))),
    [{}],
  )
}

export function choiceName(choice: VariantChoice): string {
  return Object.entries(choice)
    .map(([axis, value]) => `${axis}=${value}`)
    .join(', ')
}

/** The Figma layer name of one variant. */
export function figmaName(component: string, variantName: string): string {
  return `${component} / ${variantName}`
}

/** An entry whose variants are the cross product of `axes`, drawn by `render`. */
export function matrixEntry(
  component: string,
  axes: VariantAxes,
  render: (choice: VariantChoice) => ReactNode,
  extra: Pick<GalleryEntry, 'covers' | 'limit' | 'wide'> = {},
): GalleryEntry {
  return {
    component,
    ...extra,
    variants: expandAxes(axes).map((choice) => ({
      name: choiceName(choice),
      render: () => render(choice),
    })),
  }
}

/** An entry with hand-picked variants: `[name, render]` pairs. */
export function listEntry(
  component: string,
  variants: readonly (readonly [string, () => ReactNode])[],
  extra: Pick<GalleryEntry, 'covers' | 'limit' | 'wide'> = {},
): GalleryEntry {
  return {
    component,
    ...extra,
    variants: variants.map(([name, render]) => ({ name, render })),
  }
}
