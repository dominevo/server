/**
 * The layouts of a page. A person's edit stores one breakpoint; the others are derived when read,
 * until edited themselves. A stored layout places every section and widget exactly once.
 *
 * The order of the sections IN THE LIST of a layout is the order they are read in, and the other sizes
 * take it from there. Their places cannot tell it: a section that grows pushes down the ones under it,
 * and then a section of other columns is higher than one that comes before it. Only moving a section
 * changes the list; a new one goes last.
 */
import {
  DASHBOARD_COLUMNS,
  type DashboardBreakpoint,
  DashboardBreakpointSchema,
  type DashboardPage,
  type DashboardSection,
  type GridItem,
  type PageLayout,
  PageLayoutSchema,
  type SectionPos,
} from '@dominevo/types/client'
import {
  bottomOf,
  flow,
  type GridSize,
  pack,
  placeNew,
  readingOrder,
  reflow,
  separate,
  stack,
} from './layout'
import { refitSize } from './size-scale'
import { sizesOfStyle } from './style-sizes'

export interface PageLayoutView {
  readonly layout: PageLayout
  /** Nobody edited this breakpoint: it was worked out from another one. */
  readonly derived: boolean
}

/** Used only when neither a layout nor a seed says how large a widget is. */
const DEFAULT_WIDGET_SIZE: GridSize = { w: 2, h: 1 }

/** Half of a wide page, so the next section goes beside it; all of a phone. */
export const newSectionWidth = (columns: number): number =>
  columns > DASHBOARD_COLUMNS.phone ? columns / 2 : columns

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

/** The sections where `items` put them, in their own order; one without an item is left out. */
export function atItems(
  sections: readonly SectionPos[],
  items: readonly GridItem[],
): readonly SectionPos[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  return sections.flatMap((pos) => {
    const item = byId.get(pos.id)
    return item ? [{ ...pos, x: item.x, y: item.y, w: item.w }] : []
  })
}

/**
 * Sections are always packed: a gap above one is closed, unlike a gap between widgets, which a
 * resize may have left on purpose. A section that grew pushes down the ones under it, and none of
 * them passes another.
 */
export function settleSections(
  sections: readonly SectionPos[],
  columns: number,
): readonly SectionPos[] {
  const items = sections.toSorted(readingOrder).map(sectionItem)
  return atItems(sections, stack(items, columns))
}

/** The sizes a widget may have, by its id; none for one that may have any. */
type ScaleOf = (widgetId: string) => readonly GridSize[]

function scalesOf(page: DashboardPage): ScaleOf {
  const widgets = page.sections.flatMap((section) => section.widgets)
  const byId = new Map(widgets.map((widget) => [widget.id, widget]))
  return (id) => {
    const widget = byId.get(id)
    return widget ? sizesOfStyle(widget) : []
  }
}

/** A widget that has to be narrower takes a size of its style; the others keep their height. */
function narrowed(item: GridItem, columns: number, scaleOf: ScaleOf): GridItem {
  if (item.w <= columns) return item
  return { ...item, ...refitSize(scaleOf(item.id), { w: columns, h: item.h }, columns) }
}

function deriveSection(pos: SectionPos, columns: number, scaleOf: ScaleOf): SectionPos {
  if (pos.w <= columns) return pos
  const widgets = pos.widgets.map((item) => narrowed(item, columns, scaleOf))
  return { ...pos, w: columns, widgets: [...reflow(widgets, columns)] }
}

function deriveLayout(source: PageLayout, columns: number, scaleOf: ScaleOf): PageLayout {
  const sections = source.sections.map((pos) => deriveSection(pos, columns, scaleOf))
  return { sections: [...atItems(sections, flow(sections.map(sectionItem), columns))] }
}

/** How a widget no layout places yet starts: at a size, or as the widget it is a copy of. */
export type WidgetSeed =
  | { readonly kind: 'size'; readonly size: GridSize }
  | { readonly kind: 'copy'; readonly of: string }

export type WidgetSeeds = ReadonlyMap<string, WidgetSeed>

const NO_SEEDS: WidgetSeeds = new Map()

type ItemOf = (widgetId: string) => GridItem

/** The first item of each widget in `layouts`, in whatever section. */
function itemsById(layouts: readonly PageLayout[]): ReadonlyMap<string, GridItem> {
  const items = new Map<string, GridItem>()
  for (const item of layouts.flatMap((l) => l.sections.flatMap((pos) => pos.widgets))) {
    if (!items.has(item.id)) items.set(item.id, item)
  }
  return items
}

/**
 * The item a widget brings into a section: the whole one of its own `layout`, with the keys this
 * version does not know, else only a size, since what `others` say of theirs is about them.
 */
function itemsFrom(layout: PageLayout, others: readonly PageLayout[], seeds: WidgetSeeds): ItemOf {
  const own = itemsById([layout])
  const lent = itemsById(others)
  return (id) => {
    const seed = seeds.get(id)
    const item = own.get(id) ?? (seed?.kind === 'copy' ? own.get(seed.of) : undefined)
    if (item) return { ...item, id }
    const size = lent.get(id) ?? (seed?.kind === 'size' ? seed.size : DEFAULT_WIDGET_SIZE)
    return { id, x: 0, y: 0, w: size.w, h: size.h }
  }
}

/** The items naming a widget of the section, each once. */
function keepKnown<T extends { readonly id: string }>(
  placed: readonly T[],
  known: readonly { readonly id: string }[],
): readonly T[] {
  const left = new Set(known.map(({ id }) => id))
  return placed.filter((item) => left.delete(item.id))
}

function completeSection(section: DashboardSection, pos: SectionPos, itemOf: ItemOf): SectionPos {
  const kept = keepKnown(pos.widgets, section.widgets)
  // Packing only after a removal keeps the gap a resize from the top may have left.
  const settled = kept.length < pos.widgets.length ? pack(kept, pos.w) : separate(kept, pos.w)
  const placed = new Set(kept.map(({ id }) => id))
  const widgets = section.widgets
    .filter(({ id }) => !placed.has(id))
    .reduce<readonly GridItem[]>((items, { id }) => {
      const item = itemOf(id)
      return [...items, { ...item, ...placeNew(items, item, pos.w) }]
    }, settled)
  return { ...pos, widgets: [...widgets] }
}

/** `layout` with every section and widget of the page exactly once; `others` lend what it misses. */
function completeLayout(
  page: DashboardPage,
  layout: PageLayout,
  others: readonly PageLayout[],
  columns: number,
  seeds: WidgetSeeds,
): PageLayout {
  const itemOf = itemsFrom(layout, others, seeds)
  const byId = new Map(page.sections.map((section) => [section.id, section]))
  const settle = (pos: SectionPos): readonly SectionPos[] => {
    const section = byId.get(pos.id)
    const fitted = { ...pos, w: Math.min(pos.w, columns) }
    return section ? [completeSection(section, fitted, itemOf)] : []
  }

  const kept = keepKnown(layout.sections, page.sections).flatMap(settle)
  const settled = settleSections(kept, columns)
  const placed = new Set(settled.map(({ id }) => id))
  const sections = page.sections
    .filter(({ id }) => !placed.has(id))
    .reduce<readonly SectionPos[]>((done, { id }) => {
      const lent = others.flatMap((other) => other.sections).find((pos) => pos.id === id)
      const start = lent ?? { id, x: 0, y: 0, w: newSectionWidth(columns), widgets: [] }
      const added = settle(deriveSection(start, columns, scalesOf(page)))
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
  const start = source ? deriveLayout(source, columns, scalesOf(page)) : { sections: [] }
  return { layout: completeLayout(page, start, sources, columns, NO_SEEDS), derived: true }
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

const idsOf = (named: readonly { readonly id: string }[]): string =>
  named
    .map(({ id }) => id)
    .toSorted()
    .join()

/** Whether every section of the page that `layout` places has exactly its widgets there. */
function agrees(page: DashboardPage, layout: PageLayout): boolean {
  const byId = new Map(page.sections.map((section) => [section.id, section]))
  return layout.sections.every((pos) => {
    const section = byId.get(pos.id)
    return !section || idsOf(section.widgets) === idsOf(pos.widgets)
  })
}

/**
 * A layout of a breakpoint only a newer version knows, its sections holding the widgets they have
 * now. How many columns it has is unknown, so it is only settled inside the ones it already uses.
 * A section it misses is not placed, and one it still places after its deletion stays: that version
 * derives the first and ignores the second.
 */
function followSections(page: DashboardPage, layout: PageLayout, seeds: WidgetSeeds): PageLayout {
  const itemOf = itemsFrom(layout, [], seeds)
  const byId = new Map(page.sections.map((section) => [section.id, section]))
  const sections = layout.sections.map((pos) => {
    const section = byId.get(pos.id)
    return section ? completeSection(section, pos, itemOf) : pos
  })
  const columns = Math.max(1, ...sections.map((pos) => pos.x + pos.w))
  return { ...layout, sections: [...settleSections(sections, columns)] }
}

type StoredLayout = readonly [breakpoint: string, layout: PageLayout]

function unknownLayouts(page: DashboardPage, seeds: WidgetSeeds): readonly StoredLayout[] {
  return Object.entries(page.layouts).flatMap(([breakpoint, stored]): readonly StoredLayout[] => {
    if (DashboardBreakpointSchema.safeParse(breakpoint).success) return []
    const layout = PageLayoutSchema.safeParse(stored)
    if (!layout.success || agrees(page, layout.data)) return []
    return [[breakpoint, followSections(page, layout.data, seeds)]]
  })
}

/**
 * Run after every edit of a page, of its sections and widgets or of a layout: each STORED layout
 * gains what was added, at the first free place, loses what was deleted, and has its sections packed.
 * No layout is created. `seeds` say how the widgets just added start.
 */
export function reconcile(page: DashboardPage, seeds: WidgetSeeds = NO_SEEDS): DashboardPage {
  const complete = (breakpoint: DashboardBreakpoint): PageLayout | undefined => {
    const stored = page.layouts[breakpoint]
    if (!stored) return undefined
    const others = sourcesOf(page, breakpoint)
    return completeLayout(page, stored, others, DASHBOARD_COLUMNS[breakpoint], seeds)
  }
  const phone = complete('phone')
  const tablet = complete('tablet')
  const desktop = complete('desktop')
  return {
    ...page,
    layouts: {
      ...page.layouts,
      ...Object.fromEntries(unknownLayouts(page, seeds)),
      ...(phone && { phone }),
      ...(tablet && { tablet }),
      ...(desktop && { desktop }),
    },
  }
}
