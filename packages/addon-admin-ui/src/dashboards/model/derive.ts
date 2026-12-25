/**
 * The layouts of a page. A person's edit stores one breakpoint; the others are derived when read,
 * until edited themselves. A stored layout places every section and widget exactly once.
 */
import {
  DASHBOARD_COLUMNS,
  type DashboardBreakpoint,
  type DashboardPage,
  type DashboardSection,
  type GridItem,
  type PageLayout,
  type SectionPos,
} from '@dominevo/types/client'
import { bottomOf, type GridSize, pack, placeNew, reflow, separate } from './layout'

export interface PageLayoutView {
  readonly layout: PageLayout
  /** Nobody edited this breakpoint: it was worked out from another one. */
  readonly derived: boolean
}

/** Used only when no layout of the page says how large a widget is. */
const DEFAULT_WIDGET_SIZE: GridSize = { w: 2, h: 1 }

/** The next larger layout first, then the nearest smaller. */
const SOURCES: Readonly<Record<DashboardBreakpoint, readonly DashboardBreakpoint[]>> = {
  phone: ['tablet', 'desktop'],
  tablet: ['desktop', 'phone'],
  desktop: ['tablet', 'phone'],
}

/** A section as an item of the page grid: as tall as its content, never less than one row. */
export function sectionItem(pos: SectionPos): GridItem {
  return { id: pos.id, x: pos.x, y: pos.y, w: pos.w, h: Math.max(1, bottomOf(pos.widgets)) }
}

function atItems(
  sections: readonly SectionPos[],
  items: readonly GridItem[],
): readonly SectionPos[] {
  const byId = new Map(sections.map((pos) => [pos.id, pos]))
  return items.flatMap((item) => {
    const pos = byId.get(item.id)
    return pos ? [{ ...pos, x: item.x, y: item.y, w: item.w }] : []
  })
}

/**
 * Sections are always packed: a gap above one is closed, unlike a gap between widgets, which a
 * resize may have left on purpose. A section that grew pushes down the ones under it.
 */
function settleSections(sections: readonly SectionPos[], columns: number): readonly SectionPos[] {
  return atItems(sections, pack(sections.map(sectionItem), columns))
}

function deriveSection(pos: SectionPos, columns: number): SectionPos {
  if (pos.w <= columns) return pos
  return { ...pos, w: columns, widgets: [...reflow(pos.widgets, columns)] }
}

function deriveLayout(source: PageLayout, columns: number): PageLayout {
  const sections = source.sections.map((pos) => deriveSection(pos, columns))
  return { sections: [...atItems(sections, reflow(sections.map(sectionItem), columns))] }
}

type SizeOf = (widgetId: string) => GridSize

/** The size a widget has in the first of `layouts` that places it, in whatever section. */
function sizesFrom(layouts: readonly PageLayout[]): SizeOf {
  const sizes = new Map<string, GridSize>()
  for (const item of layouts.flatMap((l) => l.sections.flatMap((pos) => pos.widgets))) {
    if (!sizes.has(item.id)) sizes.set(item.id, { w: item.w, h: item.h })
  }
  return (widgetId) => sizes.get(widgetId) ?? DEFAULT_WIDGET_SIZE
}

/** The items naming a widget of the section, each once. */
function keepKnown<T extends { readonly id: string }>(
  placed: readonly T[],
  known: readonly { readonly id: string }[],
): readonly T[] {
  const left = new Set(known.map(({ id }) => id))
  return placed.filter((item) => left.delete(item.id))
}

function completeSection(section: DashboardSection, pos: SectionPos, sizeOf: SizeOf): SectionPos {
  const kept = keepKnown(pos.widgets, section.widgets)
  // Packing only after a removal keeps the gap a resize from the top may have left.
  const settled = kept.length < pos.widgets.length ? pack(kept, pos.w) : separate(kept, pos.w)
  const placed = new Set(kept.map(({ id }) => id))
  const widgets = section.widgets
    .filter(({ id }) => !placed.has(id))
    .reduce<readonly GridItem[]>(
      (items, { id }) => [...items, { id, ...placeNew(items, sizeOf(id), pos.w) }],
      settled,
    )
  return { ...pos, widgets: [...widgets] }
}

/** `layout` with every section and widget of the page exactly once; `others` lend what it misses. */
function completeLayout(
  page: DashboardPage,
  layout: PageLayout,
  others: readonly PageLayout[],
  columns: number,
): PageLayout {
  const sizeOf = sizesFrom([layout, ...others])
  const byId = new Map(page.sections.map((section) => [section.id, section]))
  const settle = (pos: SectionPos): readonly SectionPos[] => {
    const section = byId.get(pos.id)
    const fitted = { ...pos, w: Math.min(pos.w, columns) }
    return section ? [completeSection(section, fitted, sizeOf)] : []
  }

  const kept = keepKnown(layout.sections, page.sections).flatMap(settle)
  const settled = settleSections(kept, columns)
  const placed = new Set(settled.map(({ id }) => id))
  const sections = page.sections
    .filter(({ id }) => !placed.has(id))
    .reduce<readonly SectionPos[]>((done, { id }) => {
      const lent = others.flatMap((other) => other.sections).find((pos) => pos.id === id)
      const start = lent ?? { id, x: 0, y: 0, w: columns, widgets: [] }
      const added = settle(deriveSection(start, columns))
      const taken = done.map(sectionItem)
      return [
        ...done,
        ...added.map((pos) => {
          const { x, y, w } = placeNew(taken, sectionItem(pos), columns)
          return { ...pos, x, y, w }
        }),
      ]
    }, settled)
  return { ...layout, sections: [...sections] }
}

function sourcesOf(page: DashboardPage, breakpoint: DashboardBreakpoint): readonly PageLayout[] {
  return SOURCES[breakpoint].flatMap((source) => page.layouts[source] ?? [])
}

export function layoutFor(page: DashboardPage, breakpoint: DashboardBreakpoint): PageLayoutView {
  const stored = page.layouts[breakpoint]
  if (stored) return { layout: stored, derived: false }
  const columns = DASHBOARD_COLUMNS[breakpoint]
  const sources = sourcesOf(page, breakpoint)
  const [source] = sources
  const start = source ? deriveLayout(source, columns) : { sections: [] }
  return { layout: completeLayout(page, start, sources, columns), derived: true }
}

/** Stores the layout of one breakpoint, its sections settled; the other breakpoints stay as they are. */
export function withLayout(
  page: DashboardPage,
  breakpoint: DashboardBreakpoint,
  layout: PageLayout,
): DashboardPage {
  const sections = [...settleSections(layout.sections, DASHBOARD_COLUMNS[breakpoint])]
  return { ...page, layouts: { ...page.layouts, [breakpoint]: { ...layout, sections } } }
}

/**
 * Run after every edit of a page, of its sections and widgets or of a layout: each STORED layout
 * gains what was added, at the first free place, loses what was deleted, and has its sections packed.
 * No layout is created.
 */
export function reconcile(page: DashboardPage): DashboardPage {
  const complete = (breakpoint: DashboardBreakpoint): PageLayout | undefined => {
    const stored = page.layouts[breakpoint]
    if (!stored) return undefined
    return completeLayout(page, stored, sourcesOf(page, breakpoint), DASHBOARD_COLUMNS[breakpoint])
  }
  const phone = complete('phone')
  const tablet = complete('tablet')
  const desktop = complete('desktop')
  return {
    ...page,
    layouts: {
      ...page.layouts,
      ...(phone && { phone }),
      ...(tablet && { tablet }),
      ...(desktop && { desktop }),
    },
  }
}
