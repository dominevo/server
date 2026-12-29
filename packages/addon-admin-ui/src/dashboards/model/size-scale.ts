/** Which of the sizes a widget may have it takes. Pure; the sizes come from its style. */
import type { GridSize } from './layout'

/** The sizes a widget may have. */
export interface StyleScale {
  /** From the smallest to the largest. */
  readonly sizes: readonly GridSize[]
  /** The size it is added with. */
  readonly start: GridSize
}

export const sameSize = (a: GridSize, b: GridSize): boolean => a.w === b.w && a.h === b.h

/** Fewest columns and rows away; as far, the one of the same width, then the smaller one. */
const byDistance =
  (to: GridSize) =>
  (a: GridSize, b: GridSize): number => {
    const away = (one: GridSize): number => Math.abs(one.w - to.w) + Math.abs(one.h - to.h)
    const widens = (one: GridSize): number => (one.w === to.w ? 0 : 1)
    return away(a) - away(b) || widens(a) - widens(b) || a.w * a.h - b.w * b.h
  }

const within = (sizes: readonly GridSize[], room: GridSize): readonly GridSize[] =>
  sizes.filter(({ w, h }) => w <= room.w && h <= room.h)

/** The size nearest to `wanted`, which may be part of a cell, or `null` where none has room. */
export function nearestSize(
  sizes: readonly GridSize[],
  wanted: GridSize,
  room: GridSize,
): GridSize | null {
  return within(sizes, room).toSorted(byDistance(wanted))[0] ?? null
}

/**
 * The size a widget takes in a section of `columns`: its own when it may have it, else the nearest.
 * A section narrower than all of them is filled.
 */
export function refitSize(sizes: readonly GridSize[], size: GridSize, columns: number): GridSize {
  const nearest = nearestSize(sizes, size, { w: columns, h: Number.POSITIVE_INFINITY })
  if (nearest) return nearest
  const [smallest] = sizes.toSorted((a, b) => a.w - b.w || a.h - b.h)
  return smallest ? { w: columns, h: smallest.h } : size
}

/** One step to a side: 1 or -1 in `w` or in `h`, 0 in the other. */
export interface SizeStep {
  readonly w: number
  readonly h: number
}

/** The next size in a direction, or `null` past the last: the nearest there, changing the other side least. */
export function nextSize(
  sizes: readonly GridSize[],
  from: GridSize,
  step: SizeStep,
  room: GridSize,
): GridSize | null {
  const along = (one: GridSize): number => (one.w - from.w) * step.w + (one.h - from.h) * step.h
  const across = (one: GridSize): number =>
    step.w === 0 ? Math.abs(one.w - from.w) : Math.abs(one.h - from.h)
  return (
    within(sizes, room)
      .filter((one) => along(one) > 0)
      .toSorted(
        (a, b) => along(a) - along(b) || across(a) - across(b) || a.w * a.h - b.w * b.h,
      )[0] ?? null
  )
}
