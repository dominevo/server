/**
 * The dashboard being edited. Nothing here reaches the hub: a save sends `content`, and its answer
 * comes back as an action.
 */
import type {
  DashboardBackground,
  DashboardBreakpoint,
  DashboardChip,
  DashboardContent,
  DashboardPage,
  DashboardSection,
  DashboardWidget,
} from '@dominevo/types/client'
import { applyEdit, arrangedAgainst } from './draft-edits'
import type { GridPoint, GridRect, GridSize } from './layout'
import { sameContent } from './same-content'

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

export interface DropPlace {
  readonly breakpoint: DashboardBreakpoint
  readonly to: GridPoint
}

/** What a widget has beside its own config. */
export type WidgetOptions = Pick<DashboardWidget, 'look' | 'tap' | 'visible'>

/** The second value of a tile: what another device says. */
export interface WidgetSecond {
  readonly device: number
}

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
      /** Where it was dropped; else each layout has it at its first free place. */
      readonly at?: DropPlace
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
  | { readonly type: 'delete-section'; readonly sectionId: string }
  | {
      readonly type: 'add-page'
      readonly page: NewPage
      /** The one being edited: a page stores at least one layout. */
      readonly breakpoint: DashboardBreakpoint
    }
  /** The last page stays: a dashboard has at least one. */
  | { readonly type: 'delete-page'; readonly pageId: string }
  | { readonly type: 'rename'; readonly target: RenameTarget; readonly title: string }
  /** `null` takes the icon off. */
  | { readonly type: 'set-icon'; readonly target: RenameTarget; readonly icon: string | null }
  | {
      readonly type: 'configure'
      readonly widgetId: string
      /** The whole config, not a patch. */
      readonly config: DashboardWidget['config']
      readonly devices?: readonly number[]
      /** All of them, not a patch: one left out is taken off. */
      readonly options?: WidgetOptions
      /** The widget it is now, where a style made it another one: it keeps its id and its place. */
      readonly becomes?: string
      /** The sizes its style may have, when that is chosen: it is refitted in every stored layout. */
      readonly sizes?: readonly GridSize[]
      /** The device of its second value; `null` takes it off, absent leaves it. */
      readonly second?: WidgetSecond | null
    }
  /** `null` takes it off. */
  | {
      readonly type: 'set-background'
      readonly pageId: string
      readonly background: DashboardBackground | null
    }
  /** All of them, in the order they are drawn: more than a page holds changes nothing. */
  | {
      readonly type: 'set-chips'
      readonly pageId: string
      readonly chips: readonly DashboardChip[]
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
    case 'saved':
      return rebase(draft, action.dashboard)
    case 'keep-mine':
      return rebase(draft, action.current)
    case 'reload':
      return draftOf(action.dashboard)
    default:
      return applyEdit(draft, action)
  }
}
