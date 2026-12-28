/** A person's edits of one breakpoint. Every other stored layout of the page follows them. */
import {
  DASHBOARD_COLUMNS,
  type DashboardBreakpoint,
  DashboardBreakpointSchema,
  type DashboardPage,
  type DashboardSection,
  type DashboardWidget,
  type PageLayout,
  type SectionPos,
} from '@dominevo/types/client'
import { atItems, layoutFor, reconcile, sectionItem, type WidgetSeeds, withLayout } from './derive'
import {
  type GridPoint,
  type GridRect,
  type GridSize,
  insertItem,
  moveItem,
  pack,
  readingOrder,
  refitItem,
  resizeItem,
  stack,
} from './layout'
import { refitSize, sameSize } from './size-scale'

function store(
  page: DashboardPage,
  breakpoint: DashboardBreakpoint,
  layout: PageLayout,
  sections: readonly SectionPos[],
  seeds?: WidgetSeeds,
): DashboardPage {
  return reconcile(withLayout(page, breakpoint, { ...layout, sections: [...sections] }), seeds)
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

export interface NewWidgetPlace {
  readonly sectionId: string
  readonly size: GridSize
  readonly to: GridPoint
}

/** Drops in a widget that is not on the page yet. */
export function insertWidget(
  page: DashboardPage,
  breakpoint: DashboardBreakpoint,
  widget: DashboardWidget,
  { sectionId, size, to }: NewWidgetPlace,
): DashboardPage {
  const { layout } = layoutFor(page, breakpoint)
  if (!layout.sections.some(({ id }) => id === sectionId)) return page
  const item = { id: widget.id, x: 0, y: 0, ...size }
  const sections = layout.sections.map((pos) =>
    pos.id === sectionId ? { ...pos, widgets: [...insertItem(pos.widgets, item, to, pos.w)] } : pos,
  )
  const content = page.sections.map((section) =>
    section.id === sectionId ? { ...section, widgets: [...section.widgets, widget] } : section,
  )
  const seeds: WidgetSeeds = new Map([[widget.id, { kind: 'size', size }]])
  return store({ ...page, sections: content }, breakpoint, layout, sections, seeds)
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

/**
 * A widget that may have only `sizes` from now on, in every stored layout: the style is one for all
 * of them and the size is of each. The page itself when it already has one everywhere.
 */
export function refitWidget(
  page: DashboardPage,
  widgetId: string,
  sizes: readonly GridSize[],
): DashboardPage {
  const refitted = DashboardBreakpointSchema.options.reduce((done, breakpoint) => {
    const layout = done.layouts[breakpoint]
    const pos = layout?.sections.find(({ widgets }) => widgets.some(({ id }) => id === widgetId))
    const item = pos?.widgets.find(({ id }) => id === widgetId)
    if (!layout || !pos || !item) return done
    const size = refitSize(sizes, item, pos.w)
    if (sameSize(size, item)) return done
    const widgets = [...refitItem(pos.widgets, widgetId, size, pos.w)]
    const sections = layout.sections.map((other) => (other === pos ? { ...pos, widgets } : other))
    return withLayout(done, breakpoint, { ...layout, sections })
  }, page)
  return refitted === page ? page : reconcile(refitted)
}

/** The list with the moved section after those above it and the one read before it; no other moves. */
function relisted(sections: readonly SectionPos[], moved: SectionPos): readonly SectionPos[] {
  const others = sections.filter((pos) => pos !== moved)
  const before = others.filter((pos) => readingOrder(pos, moved) < 0)
  const last = before.toSorted(readingOrder).at(-1)
  const at = others.findLastIndex(
    (pos) =>
      pos === last ||
      (before.includes(pos) && pos.x < moved.x + moved.w && moved.x < pos.x + pos.w),
  )
  return others.toSpliced(at + 1, 0, moved)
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
  const sections = atItems(layout.sections, moved)
  const before = layout.sections.find(({ id }) => id === sectionId)
  const after = sections.find(({ id }) => id === sectionId)
  const stayed = !before || !after || readingOrder(before, after) === 0
  return store(page, breakpoint, layout, stayed ? sections : relisted(sections, after))
}

/** Only the sides move: a section is as tall as its content. What it now covers keeps its order. */
export function resizeSection(
  page: DashboardPage,
  breakpoint: DashboardBreakpoint,
  sectionId: string,
  rect: GridRect,
): DashboardPage {
  const { layout } = layoutFor(page, breakpoint)
  const items = layout.sections.toSorted(readingOrder).map(sectionItem)
  const item = items.find(({ id }) => id === sectionId)
  if (!item) return page
  const sides = { x: rect.x, w: rect.w, y: item.y, h: item.h }
  const columns = DASHBOARD_COLUMNS[breakpoint]
  const [{ x, w } = item] = resizeItem([item], sectionId, sides, columns)
  const resized = items.map((other) => (other === item ? { ...item, x, w } : other))
  return store(page, breakpoint, layout, atItems(layout.sections, stack(resized, columns)))
}
