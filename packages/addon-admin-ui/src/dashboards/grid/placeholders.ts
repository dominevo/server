/** The free places an editor draws: a row under the last section, and where a new section would go. */
import {
  DASHBOARD_COLUMNS,
  type DashboardBreakpoint,
  type SectionPos,
} from '@dominevo/types/client'
import { newSectionWidth, sectionItem, settleSections } from '../model/derive'
import { bottomOf, placeNew, readingOrder } from '../model/layout'
import { type Box, type MinRows, type SectionBoxes, sectionBoxes, widgetBox } from './geometry'

/** One more row in the last section and in every empty one; on a phone only in the empty ones. */
export function roomRows(
  sections: readonly SectionPos[],
  breakpoint: DashboardBreakpoint,
): MinRows {
  const last = breakpoint === 'phone' ? undefined : sections.toSorted(readingOrder).at(-1)
  const roomy = sections.filter((pos) => pos === last || pos.widgets.length === 0)
  return new Map(roomy.map((pos) => [pos.id, bottomOf(pos.widgets) + 1]))
}

/** The free row of a section, as wide as the section; none in a section without one. */
export function roomBox(pos: SectionPos, boxes: SectionBoxes, minRows: MinRows): Box | undefined {
  const box = boxes.get(pos.id)
  const y = bottomOf(pos.widgets)
  if (!box || (minRows.get(pos.id) ?? 0) <= y) return undefined
  return widgetBox(box, { x: 0, y, w: pos.w, h: 1 }, pos.w)
}

const bottomPx = (box: Box): number => box.top + box.height

/** Where a new section would go. Beside another one it is as tall as what is free there. */
export function newSectionBox(
  sections: readonly SectionPos[],
  breakpoint: DashboardBreakpoint,
  minRows: MinRows,
): Box | undefined {
  const columns = DASHBOARD_COLUMNS[breakpoint]
  const size = { w: newSectionWidth(columns), h: 1 }
  // Sections are drawn packed: an empty row stored between two is no place.
  const { x, y, w } = placeNew(settleSections(sections, columns).map(sectionItem), size, columns)
  const id = 'newsection'
  const added: SectionPos = { id, x, y, w, widgets: [] }
  const boxes = sectionBoxes([...sections, added], columns, true, minRows)
  const box = boxes.get(id)
  if (!box) return undefined
  const others = sections.flatMap((pos) => {
    const other = boxes.get(pos.id)
    return other ? [{ pos, box: other }] : []
  })
  const beside = others.filter(
    ({ pos, box: other }) =>
      (pos.x + pos.w <= x || pos.x >= x + w) &&
      other.top < bottomPx(box) &&
      bottomPx(other) > box.top,
  )
  return {
    ...box,
    height: Math.max(box.height, ...beside.map((one) => bottomPx(one.box) - box.top)),
  }
}
