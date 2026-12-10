/**
 * Selector vocabulary shared by every renderer (web, React Native). No DOM,
 * no React Native: icons are ids, strings come from the host's i18n.
 */

export type SelectorKind = 'single' | 'multi' | 'menu' | 'date' | 'datetime'

/** What an empty multi-selection means: every value (a filter) or none (a pick list). */
export type SelectorEmptyMeans = 'all' | 'none'

/** How a selector opens: a bottom sheet on a compact window, an anchored popover otherwise. */
export type SelectorPresentation = 'sheet' | 'popover'

export interface SelectorViewport {
  readonly width: number
  readonly height: number
}

export type SelectorValue = string | readonly string[] | number | null

export interface SelectorOption {
  readonly value: string
  readonly label: string
  /** Second line under the label. */
  readonly detail?: string
  /** Facet count, right aligned. */
  readonly count?: number
  /** An icon is data: each renderer maps the id. */
  readonly iconId?: string
  readonly disabled?: boolean
  /** Menu rows only. */
  readonly tone?: 'default' | 'danger'
  /** One level of hierarchy (a tri-state parent). */
  readonly children?: readonly SelectorOption[]
}

export interface SelectorGroup {
  readonly id: string
  readonly title: string
  readonly options: readonly SelectorOption[]
}

/** Every string comes from the host's i18n; the core has none. */
export interface SelectorLabels {
  readonly all: string
  readonly clear: string
  readonly done: string
  readonly searchPlaceholder: string
  readonly noMatches: string
  readonly loading: string
  readonly failed: string
  readonly retry: string
  /** Text of a list that has no rows at all (not the same as no search match). */
  readonly noOptions: string
}

/** The header action of a multi selector, named for what an empty selection means. */
export type SelectorHeaderAction =
  | { readonly kind: 'all'; readonly pressed: boolean }
  | { readonly kind: 'clear' }
