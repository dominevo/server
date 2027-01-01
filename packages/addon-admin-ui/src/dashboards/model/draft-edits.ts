/** What each edit makes of a draft, and which layouts of a page only followed one. */
import {
  DASHBOARD_BOUNDS,
  type DashboardBackground,
  type DashboardBreakpoint,
  type DashboardChip,
  DashboardBreakpointSchema,
  type DashboardContent,
  type DashboardPage,
  type DashboardSection,
  type DashboardWidget,
} from '@dominevo/types/client'
import { layoutFor, reconcile, type WidgetSeed, type WidgetSeeds } from './derive'
import type {
  DashboardDraft,
  DraftEdit,
  DropPlace,
  NewPage,
  RenameTarget,
  SectionTarget,
  WidgetDestination,
  WidgetOptions,
  WidgetSecond,
  WidgetTarget,
} from './draft'
import {
  insertWidget,
  moveSection,
  moveWidget,
  refitWidget,
  resizeSection,
  resizeWidget,
} from './edit-layout'
import type { GridPoint, GridRect, GridSize } from './layout'
import { differingLayouts, sameLayout, sameWidgets } from './same-content'

// ── Layouts that only followed ──────────────────────────────────────────────

const layoutKey = (pageId: string, breakpoint: string): string => `${pageId}/${breakpoint}`

type Layouts = DashboardPage['layouts']

const layoutsWhere = (layouts: Layouts, keep: (breakpoint: string) => boolean): Layouts =>
  Object.fromEntries(Object.entries(layouts).filter(([breakpoint]) => keep(breakpoint)))

/**
 * A page holding the same widgets as when it was saved gets back the layouts nobody arranged since:
 * following a widget out and back in would otherwise leave them rearranged by an undone change.
 */
function withFollowersBack(
  page: DashboardPage,
  original: DashboardPage,
  arranged: ReadonlySet<string>,
): DashboardPage {
  if (!sameWidgets(page, original)) return page
  const back = layoutsWhere(
    original.layouts,
    (breakpoint) => !arranged.has(layoutKey(page.id, breakpoint)),
  )
  return { ...page, layouts: { ...page.layouts, ...back } }
}

/** The page without the layout of `breakpoint`, if it was not stored before and says nothing new. */
function withoutNeedless(
  page: DashboardPage,
  original: DashboardPage,
  breakpoint: DashboardBreakpoint,
): DashboardPage {
  const stored = page.layouts[breakpoint]
  if (!stored || original.layouts[breakpoint]) return page
  const layouts = layoutsWhere(page.layouts, (other) => other !== breakpoint)
  if (!DashboardBreakpointSchema.options.some((other) => layouts[other])) return page
  const without = { ...page, layouts }
  return sameLayout(layoutFor(without, breakpoint).layout, stored) ? without : page
}

/** Every layout that is not the one of `baseline`: nothing may put that one back over it. */
export function arrangedAgainst(
  content: DashboardContent,
  baseline: DashboardContent,
): ReadonlySet<string> {
  const keys = content.pages.flatMap((page) => {
    const original = baseline.pages.find(({ id }) => id === page.id)
    if (!original) return []
    return differingLayouts(page, original).map((breakpoint) => layoutKey(page.id, breakpoint))
  })
  return new Set(keys)
}

// ── Edits ───────────────────────────────────────────────────────────────────

type PageTest = (page: DashboardPage) => boolean
type PageEdit = (page: DashboardPage) => DashboardPage

const hasSection =
  (sectionId: string): PageTest =>
  (page) =>
    page.sections.some(({ id }) => id === sectionId)

const hasWidget =
  (widgetId: string): PageTest =>
  (page) =>
    page.sections.some((section) => section.widgets.some(({ id }) => id === widgetId))

const withPage = (draft: DashboardDraft, page: DashboardPage): DashboardDraft => ({
  ...draft,
  content: {
    ...draft.content,
    pages: draft.content.pages.map((other) => (other.id === page.id ? page : other)),
  },
})

/** `breakpoint` is the one the person arranged, if the edit is of a layout. */
function editPage(
  draft: DashboardDraft,
  which: PageTest,
  edit: PageEdit,
  breakpoint?: DashboardBreakpoint,
): DashboardDraft {
  const before = draft.content.pages.find(which)
  const after = before && edit(before)
  if (!after || after === before) return draft
  const original = draft.baseline.pages.find(({ id }) => id === after.id)
  if (!original) return withPage(draft, after)
  if (!breakpoint) return withPage(draft, withFollowersBack(after, original, draft.arranged))

  const key = layoutKey(after.id, breakpoint)
  const arranged = new Set([...draft.arranged, key])
  const followed = withFollowersBack(after, original, arranged)
  const page = withoutNeedless(followed, original, breakpoint)
  if (!differingLayouts(page, original).includes(breakpoint)) arranged.delete(key)
  return withPage({ ...draft, arranged }, page)
}

type WidgetsEdit = (widgets: readonly DashboardWidget[]) => readonly DashboardWidget[]

const editWidgets = (page: DashboardPage, edit: WidgetsEdit): DashboardPage => ({
  ...page,
  sections: page.sections.map((s) => ({ ...s, widgets: [...edit(s.widgets)] })),
})

const sizeSeeds = (sizes: ReadonlyMap<string, GridSize>): WidgetSeeds =>
  new Map([...sizes].map(([id, size]): [string, WidgetSeed] => [id, { kind: 'size', size }]))

function addSection(
  draft: DashboardDraft,
  pageId: string,
  section: DashboardSection,
  sizes: ReadonlyMap<string, GridSize>,
): DashboardDraft {
  return editPage(
    draft,
    ({ id }) => id === pageId,
    (page) => reconcile({ ...page, sections: [...page.sections, section] }, sizeSeeds(sizes)),
  )
}

function addWidget(
  draft: DashboardDraft,
  sectionId: string,
  widget: DashboardWidget,
  size: GridSize,
  at: DropPlace | undefined,
): DashboardDraft {
  if (at) {
    const place = { sectionId, size, to: at.to }
    const edit: PageEdit = (page) => insertWidget(page, at.breakpoint, widget, place)
    return editPage(draft, hasSection(sectionId), edit, at.breakpoint)
  }
  return editPage(draft, hasSection(sectionId), (page) => {
    const sections = page.sections.map((section) =>
      section.id === sectionId ? { ...section, widgets: [...section.widgets, widget] } : section,
    )
    return reconcile({ ...page, sections }, sizeSeeds(new Map([[widget.id, size]])))
  })
}

function copyWidget(draft: DashboardDraft, widgetId: string, copyId: string): DashboardDraft {
  const withCopy: WidgetsEdit = (widgets) =>
    widgets.flatMap((widget) =>
      widget.id === widgetId ? [widget, { ...widget, id: copyId }] : [widget],
    )
  const seeds: WidgetSeeds = new Map([[copyId, { kind: 'copy', of: widgetId }]])
  return editPage(draft, hasWidget(widgetId), (page) =>
    reconcile(editWidgets(page, withCopy), seeds),
  )
}

function deleteWidget(draft: DashboardDraft, widgetId: string): DashboardDraft {
  return editPage(draft, hasWidget(widgetId), (page) =>
    reconcile(editWidgets(page, (widgets) => widgets.filter(({ id }) => id !== widgetId))),
  )
}

function addPage(
  draft: DashboardDraft,
  page: NewPage,
  breakpoint: DashboardBreakpoint,
): DashboardDraft {
  const added: DashboardPage = {
    ...page,
    sections: [],
    layouts: { [breakpoint]: { sections: [] } },
  }
  return { ...draft, content: { ...draft.content, pages: [...draft.content.pages, added] } }
}

function deleteSection(draft: DashboardDraft, sectionId: string): DashboardDraft {
  return editPage(draft, hasSection(sectionId), (page) =>
    reconcile({ ...page, sections: page.sections.filter(({ id }) => id !== sectionId) }),
  )
}

/** Nothing opens a page that is gone. */
function withoutTapTo(widget: DashboardWidget, pageId: string): DashboardWidget {
  if (widget.tap?.kind !== 'page' || widget.tap.pageId !== pageId) return widget
  const { tap: _gone, ...others } = widget
  return others
}

function deletePage(draft: DashboardDraft, pageId: string): DashboardDraft {
  const kept = draft.content.pages.filter(({ id }) => id !== pageId)
  if (kept.length === 0 || kept.length === draft.content.pages.length) return draft
  const pages = kept.map((page) =>
    editWidgets(page, (widgets) => widgets.map((one) => withoutTapTo(one, pageId))),
  )
  return { ...draft, content: { ...draft.content, pages } }
}

type Label = Partial<Pick<DashboardPage, 'title' | 'icon'>>

/** A new title or icon for the dashboard, a page or a section. */
function relabel(draft: DashboardDraft, target: RenameTarget, label: Label): DashboardDraft {
  switch (target.kind) {
    case 'dashboard':
      return { ...draft, content: { ...draft.content, ...label } }
    case 'page':
      return editPage(
        draft,
        ({ id }) => id === target.id,
        (page) => ({ ...page, ...label }),
      )
    case 'section':
      return editPage(draft, hasSection(target.id), (page) => ({
        ...page,
        sections: page.sections.map((s) => (s.id === target.id ? { ...s, ...label } : s)),
      }))
  }
}

function withOptions(widget: DashboardWidget, options: WidgetOptions): DashboardWidget {
  const { look: _look, tap: _tap, visible: _visible, ...others } = widget
  const { look, tap, visible } = options
  return { ...others, ...(look && { look }), ...(tap && { tap }), ...(visible && { visible }) }
}

/** Each layout this changes was arranged by the person: nothing puts the saved one back over it. */
function refit(
  draft: DashboardDraft,
  widgetId: string,
  sizes: readonly GridSize[],
): DashboardDraft {
  const before = draft.content.pages.find(hasWidget(widgetId))
  const after = before && refitWidget(before, widgetId, sizes)
  if (!before || !after || after === before) return draft
  const original = draft.baseline.pages.find(({ id }) => id === after.id)
  if (!original) return withPage(draft, after)
  const arranged = new Set(draft.arranged)
  for (const breakpoint of differingLayouts(after, before)) {
    arranged.add(layoutKey(after.id, breakpoint))
  }
  return withPage({ ...draft, arranged }, after)
}

/** An object is spread as it is: what this version does not know of it stays. */
const fieldsOf = (value: unknown): object =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}

/** Only a tile of a device has a second value: it does not stay on what becomes another widget. */
function withSecond(
  widget: DashboardWidget,
  second: WidgetSecond | null | undefined,
): DashboardWidget {
  const { second: stored, ...others } = widget
  if (widget.source !== 'core' || widget.widgetId !== 'device-tile' || second === null)
    return others
  return second === undefined ? widget : { ...others, second: { ...fieldsOf(stored), ...second } }
}

const isPage =
  (pageId: string) =>
  ({ id }: DashboardPage): boolean =>
    id === pageId

function setBackground(
  draft: DashboardDraft,
  pageId: string,
  background: DashboardBackground | null,
): DashboardDraft {
  return editPage(draft, isPage(pageId), ({ background: _old, ...page }) =>
    background === null ? page : { ...page, background },
  )
}

function setChips(
  draft: DashboardDraft,
  pageId: string,
  chips: readonly DashboardChip[],
): DashboardDraft {
  if (chips.length > DASHBOARD_BOUNDS.chipsPerPage) return draft
  return editPage(draft, isPage(pageId), ({ chips: _old, ...page }) =>
    chips.length === 0 ? page : { ...page, chips: [...chips] },
  )
}

type Configure = Extract<DraftEdit, { readonly type: 'configure' }>

function configure(draft: DashboardDraft, edit: Configure): DashboardDraft {
  const { widgetId, config, devices, options, becomes, sizes, second } = edit
  const set = (widget: DashboardWidget): DashboardWidget => {
    if (widget.id !== widgetId) return widget
    const configured = {
      ...widget,
      ...(becomes !== undefined && { widgetId: becomes }),
      config,
      devices: [...(devices ?? widget.devices)],
    }
    const optioned = options ? withOptions(configured, options) : configured
    return withSecond(optioned, second)
  }
  const configured = editPage(draft, hasWidget(widgetId), (page) =>
    editWidgets(page, (widgets) => widgets.map(set)),
  )
  return sizes ? refit(configured, widgetId, sizes) : configured
}

function move(
  draft: DashboardDraft,
  breakpoint: DashboardBreakpoint,
  target: WidgetDestination | SectionTarget,
  to: GridPoint,
): DashboardDraft {
  if (target.kind === 'section') {
    const edit: PageEdit = (page) => moveSection(page, breakpoint, target.id, to)
    return editPage(draft, hasSection(target.id), edit, breakpoint)
  }
  const edit: PageEdit = (page) => moveWidget(page, breakpoint, target.id, target.sectionId, to)
  return editPage(draft, hasWidget(target.id), edit, breakpoint)
}

function resize(
  draft: DashboardDraft,
  breakpoint: DashboardBreakpoint,
  target: WidgetTarget | SectionTarget,
  rect: GridRect,
): DashboardDraft {
  const [which, resized] =
    target.kind === 'section'
      ? [hasSection(target.id), resizeSection]
      : [hasWidget(target.id), resizeWidget]
  return editPage(draft, which, (page) => resized(page, breakpoint, target.id, rect), breakpoint)
}

export function applyEdit(draft: DashboardDraft, edit: DraftEdit): DashboardDraft {
  switch (edit.type) {
    case 'move':
      return move(draft, edit.breakpoint, edit.target, edit.to)
    case 'resize':
      return resize(draft, edit.breakpoint, edit.target, edit.rect)
    case 'add-widget':
      return addWidget(draft, edit.sectionId, edit.widget, edit.size, edit.at)
    case 'copy-widget':
      return copyWidget(draft, edit.widgetId, edit.copyId)
    case 'delete-widget':
      return deleteWidget(draft, edit.widgetId)
    case 'add-section':
      return addSection(draft, edit.pageId, edit.section, edit.sizes ?? new Map())
    case 'delete-section':
      return deleteSection(draft, edit.sectionId)
    case 'add-page':
      return addPage(draft, edit.page, edit.breakpoint)
    case 'delete-page':
      return deletePage(draft, edit.pageId)
    case 'rename':
      return relabel(draft, edit.target, { title: edit.title })
    case 'set-icon':
      return relabel(draft, edit.target, { icon: edit.icon ?? undefined })
    case 'configure':
      return configure(draft, edit)
    case 'set-background':
      return setBackground(draft, edit.pageId, edit.background)
    case 'set-chips':
      return setChips(draft, edit.pageId, edit.chips)
  }
}
