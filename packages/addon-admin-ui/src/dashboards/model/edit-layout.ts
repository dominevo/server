/** A person's edits of one breakpoint. Every other stored layout of the page follows them. */
import {
  DASHBOARD_COLUMNS,
  type DashboardBreakpoint,
  type DashboardPage,
  type DashboardSection,
  type PageLayout,
  type SectionPos,
} from '@dominevo/types/client'
import { atItems, layoutFor, reconcile, sectionItem, withLayout } from './derive'
import { type GridPoint, type GridRect, insertItem, moveItem, pack, resizeItem } from './layout'

function store(
  page: DashboardPage,
  breakpoint: DashboardBreakpoint,
  layout: PageLayout,
  sections: readonly SectionPos[],
): DashboardPage {
  return reconcile(withLayout(page, breakpoint, { ...layout, sections: [...sections] }))
}

function moveContent(
  sections: readonly DashboardSection[],
  widgetId: string,
  sectionId: string,
): readonly DashboardSection[] {
  const moved = sections.flatMap((section) => section.widgets).filter(({ id }) => id === widgetId)
  return sections.map((section) => {
    const others = section.widgets.filter(({ id }) => id !== widgetId)
    return { ...section, widgets: section.id === sectionId ? [...others, ...moved] : others }
  })
}

/** Drops a widget at `to`, a place in the section `sectionId`, its own or another one. */
export function moveWidget(
  page: DashboardPage,
  breakpoint: DashboardBreakpoint,
  widgetId: string,
  sectionId: string,
  to: GridPoint,
): DashboardPage {
  const { layout } = layoutFor(page, breakpoint)
  const from = layout.sections.find((pos) => pos.widgets.some(({ id }) => id === widgetId))
  const item = from?.widgets.find(({ id }) => id === widgetId)
  if (!from || !item || !layout.sections.some(({ id }) => id === sectionId)) return page

  if (from.id === sectionId) {
    const sections = layout.sections.map((pos) =>
      pos.id === sectionId
        ? { ...pos, widgets: [...moveItem(pos.widgets, widgetId, to, pos.w)] }
        : pos,
    )
    return store(page, breakpoint, layout, sections)
  }
  const sections = layout.sections.map((pos) => {
    if (pos.id === sectionId) {
      return { ...pos, widgets: [...insertItem(pos.widgets, item, to, pos.w)] }
    }
    if (pos.id !== from.id) return pos
    const left = pos.widgets.filter(({ id }) => id !== widgetId)
    return { ...pos, widgets: [...pack(left, pos.w)] }
  })
  const content = [...moveContent(page.sections, widgetId, sectionId)]
  return store({ ...page, sections: content }, breakpoint, layout, sections)
}

export function resizeWidget(
  page: DashboardPage,
  breakpoint: DashboardBreakpoint,
  widgetId: string,
  rect: GridRect,
): DashboardPage {
  const { layout } = layoutFor(page, breakpoint)
  const sections = layout.sections.map((pos) =>
    pos.widgets.some(({ id }) => id === widgetId)
      ? { ...pos, widgets: [...resizeItem(pos.widgets, widgetId, rect, pos.w)] }
      : pos,
  )
  return store(page, breakpoint, layout, sections)
}

export function moveSection(
  page: DashboardPage,
  breakpoint: DashboardBreakpoint,
  sectionId: string,
  to: GridPoint,
): DashboardPage {
  const { layout } = layoutFor(page, breakpoint)
  const items = layout.sections.map(sectionItem)
  const moved = moveItem(items, sectionId, to, DASHBOARD_COLUMNS[breakpoint])
  return store(page, breakpoint, layout, atItems(layout.sections, moved))
}

/** Only the sides move: a section is as tall as its content. */
export function resizeSection(
  page: DashboardPage,
  breakpoint: DashboardBreakpoint,
  sectionId: string,
  rect: GridRect,
): DashboardPage {
  const { layout } = layoutFor(page, breakpoint)
  const items = layout.sections.map(sectionItem)
  const item = items.find(({ id }) => id === sectionId)
  if (!item) return page
  const sides = { x: rect.x, w: rect.w, y: item.y, h: item.h }
  const resized = resizeItem(items, sectionId, sides, DASHBOARD_COLUMNS[breakpoint])
  return store(page, breakpoint, layout, atItems(layout.sections, resized))
}
