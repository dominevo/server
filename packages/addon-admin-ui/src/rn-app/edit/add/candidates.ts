/**
 * What the Add sheet lists, worked out from what the hub lists for the person asking: one entry for
 * each device, a container in place of its children, put on the page as its main child. Pure.
 */
import { type TileSections, tolerantQuery } from '@dominevo/types'
import { mainChildOf } from '../../../dashboards/model/containers'
import {
  bottomOf,
  type GridPoint,
  type GridRect,
  type GridSize,
  readingOrder,
} from '../../../dashboards/model/layout'

/** As many at a time as the chips of a page: a house has hundreds of devices. */
export const ADD_PAGE_SIZE = 20

export interface Candidate {
  /** As the hub lists it: the device, or the container that stands for its children. */
  readonly id: number
  /** What a widget of it is put on: itself, or the main child of the container. */
  readonly deviceId: number
}

/** Every device the person may see, cameras last, in the order the hub gives them. */
export function candidatesOf(sections: TileSections): readonly Candidate[] {
  const { devices, cameras, containers } = sections
  return [...new Set([...devices, ...cameras])].map((id) => ({
    id,
    deviceId: mainChildOf(containers, id),
  }))
}

/** Those of one room; `null` when the hub lists no such room for this person. */
export function candidatesIn(
  sections: TileSections,
  locationId: string,
): readonly Candidate[] | null {
  const room = sections.locations.find(({ id }) => id === locationId)
  if (!room) return null
  const here = new Set(room.deviceIds)
  return candidatesOf(sections).filter(({ id }) => here.has(id))
}

/** The ones whose name answers what was typed, best first. A name not read yet answers nothing. */
export function matching<T>(
  all: readonly T[],
  nameOf: (one: T) => string | undefined,
  query: string,
): readonly T[] {
  if (query.trim() === '') return all
  const search = tolerantQuery(query)
  return all
    .flatMap((one, at) => {
      const name = nameOf(one)
      const score = name === undefined ? null : search.score({ name, details: [] })
      return score === null ? [] : [{ one, at, score }]
    })
    .toSorted((a, b) => a.score - b.score || a.at - b.at)
    .map(({ one }) => one)
}

export interface Paged<T> {
  readonly shown: readonly T[]
  /** The page drawn: the one asked for, or the last there is. */
  readonly page: number
  readonly pages: number
}

export function pageOf<T>(all: readonly T[], page: number): Paged<T> {
  const pages = Math.max(1, Math.ceil(all.length / ADD_PAGE_SIZE))
  const at = Math.min(Math.max(0, page), pages - 1)
  return { shown: all.slice(at * ADD_PAGE_SIZE, (at + 1) * ADD_PAGE_SIZE), page: at, pages }
}

const overlaps = (a: GridRect, b: GridRect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/**
 * Where new tiles go in a section `width` cells wide: after the last one there is, beside it where
 * there is room and under everything where there is not, each after the one before it.
 */
export function endPlaces(
  items: readonly GridRect[],
  sizes: readonly GridSize[],
  width: number,
): readonly GridPoint[] {
  const taken = [...items]
  return sizes.map((size) => {
    const last = taken.toSorted(readingOrder).at(-1)
    const beside = last && { x: last.x + last.w, y: last.y, ...size }
    const fits =
      beside !== undefined &&
      beside.x + size.w <= width &&
      !taken.some((other) => overlaps(beside, other))
    const place = fits ? beside : { x: 0, y: bottomOf(taken), ...size }
    taken.push(place)
    return { x: place.x, y: place.y }
  })
}
