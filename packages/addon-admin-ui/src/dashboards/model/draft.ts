/**
 * The dashboard being edited. Nothing here reaches the hub: a save sends `content`, and its answer
 * comes back as an action.
 */
import {
  type DashboardBreakpoint,
  DashboardBreakpointSchema,
  type DashboardContent,
  type DashboardPage,
  type DashboardSection,
  type DashboardWidget,
} from '@dominevo/types/client'
import { layoutFor, reconcile, type WidgetSeed, type WidgetSeeds } from './derive'
import { moveSection, moveWidget, resizeSection, resizeWidget } from './edit-layout'
import type { GridPoint, GridRect, GridSize } from './layout'
import { differingLayouts, sameContent, sameLayout, sameWidgets } from './same-content'

/** What the hub holds, as far as a draft needs it. */
export interface SavedDashboard {
  readonly id: string
  readonly revision: number
  readonly content: DashboardContent
}

export interface DashboardDraft {
  readonly id: string
  /** The revision a save is based on. */
  readonly revision: number
  readonly baseline: DashboardContent
  readonly content: DashboardContent
  /** The layouts a person changed since the baseline; the others only followed. See `layoutKey`. */
  readonly arranged: ReadonlySet<string>
}

export interface WidgetTarget {
  readonly kind: 'widget'
  readonly id: string
}

export interface SectionTarget {
  readonly kind: 'section'
  readonly id: string
}

/** A widget goes to a place in `sectionId`, its own section or another one. */
export interface WidgetDestination extends WidgetTarget {
  readonly sectionId: string
}

export type RenameTarget =
  | { readonly kind: 'dashboard' }
  | { readonly kind: 'page'; readonly id: string }
  | SectionTarget

export type NewPage = Pick<DashboardPage, 'id' | 'title' | 'icon'>

export type DraftEdit =
  | {
      readonly type: 'move'
      readonly breakpoint: DashboardBreakpoint
      readonly target: WidgetDestination | SectionTarget
      readonly to: GridPoint
    }
  | {
      readonly type: 'resize'
      readonly breakpoint: DashboardBreakpoint
      readonly target: WidgetTarget | SectionTarget
      readonly rect: GridRect
    }
  | {
      readonly type: 'add-widget'
      readonly sectionId: string
      readonly widget: DashboardWidget
      readonly size: GridSize
    }
  | { readonly type: 'copy-widget'; readonly widgetId: string; readonly copyId: string }
  | { readonly type: 'delete-widget'; readonly widgetId: string }
  | {
      readonly type: 'add-section'
      readonly pageId: string
      readonly section: DashboardSection
      /** The size of each widget the section comes with, by widget id. */
      readonly sizes?: ReadonlyMap<string, GridSize>
    }
  | {
      readonly type: 'add-page'
      readonly page: NewPage
      /** The one being edited: a page stores at least one layout. */
      readonly breakpoint: DashboardBreakpoint
    }
  | { readonly type: 'rename'; readonly target: RenameTarget; readonly title: string }
  | {
      readonly type: 'configure'
      readonly widgetId: string
      /** The whole config, not a patch. */
      readonly config: DashboardWidget['config']
      readonly devices?: readonly number[]
    }

export type DraftAction =
  | DraftEdit
  /** The hub saved; what was edited while it did stays, on top of the new baseline. */
  | { readonly type: 'saved'; readonly dashboard: SavedDashboard }
  /** After a conflict: the next save goes over `current`. */
  | { readonly type: 'keep-mine'; readonly current: SavedDashboard }
  /** After a conflict: the draft is given up for the one of the hub. */
  | { readonly type: 'reload'; readonly dashboard: SavedDashboard }

export function draftOf({ id, revision, content }: SavedDashboard): DashboardDraft {
  return { id, revision, baseline: content, content, arranged: new Set() }
}

/** Compares content, so a change undone by hand leaves the draft clean. */
export const isDirty = (draft: DashboardDraft): boolean =>
  !sameContent(draft.content, draft.baseline)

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
function arrangedAgainst(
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
): DashboardDraft {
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

function rename(draft: DashboardDraft, target: RenameTarget, title: string): DashboardDraft {
  switch (target.kind) {
    case 'dashboard':
      return { ...draft, content: { ...draft.content, title } }
    case 'page':
      return editPage(
        draft,
        ({ id }) => id === target.id,
        (page) => ({ ...page, title }),
      )
    case 'section':
      return editPage(draft, hasSection(target.id), (page) => ({
        ...page,
        sections: page.sections.map((s) => (s.id === target.id ? { ...s, title } : s)),
      }))
  }
}

function configure(
  draft: DashboardDraft,
  widgetId: string,
  config: DashboardWidget['config'],
  devices: readonly number[] | undefined,
): DashboardDraft {
  const set = (widget: DashboardWidget): DashboardWidget =>
    widget.id === widgetId
      ? { ...widget, config, devices: [...(devices ?? widget.devices)] }
      : widget
  return editPage(draft, hasWidget(widgetId), (page) =>
    editWidgets(page, (widgets) => widgets.map(set)),
  )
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

/** The draft over another saved state, its content untouched. */
function rebase(draft: DashboardDraft, onto: SavedDashboard): DashboardDraft {
  // The answer to a save of a dashboard that was left meanwhile.
  if (onto.id !== draft.id) return draft
  return {
    ...draft,
    revision: onto.revision,
    baseline: onto.content,
    arranged: arrangedAgainst(draft.content, onto.content),
  }
}

export function draftReducer(draft: DashboardDraft, action: DraftAction): DashboardDraft {
  switch (action.type) {
    case 'move':
      return move(draft, action.breakpoint, action.target, action.to)
    case 'resize':
      return resize(draft, action.breakpoint, action.target, action.rect)
    case 'add-widget':
      return addWidget(draft, action.sectionId, action.widget, action.size)
    case 'copy-widget':
      return copyWidget(draft, action.widgetId, action.copyId)
    case 'delete-widget':
      return deleteWidget(draft, action.widgetId)
    case 'add-section':
      return addSection(draft, action.pageId, action.section, action.sizes ?? new Map())
    case 'add-page':
      return addPage(draft, action.page, action.breakpoint)
    case 'rename':
      return rename(draft, action.target, action.title)
    case 'configure':
      return configure(draft, action.widgetId, action.config, action.devices)
    case 'saved':
      return rebase(draft, action.dashboard)
    case 'keep-mine':
      return rebase(draft, action.current)
    case 'reload':
      return draftOf(action.dashboard)
  }
}
