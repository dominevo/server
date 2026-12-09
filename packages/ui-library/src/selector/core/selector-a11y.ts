import type { SelectorKind } from './selector-types'

export type SelectorWebRole =
  | 'combobox'
  | 'button'
  | 'listbox'
  | 'menu'
  | 'grid'
  | 'option'
  | 'menuitem'
  | 'gridcell'

export type SelectorNativeRole = 'radio' | 'checkbox' | 'menuitem' | 'button'

export interface SelectorA11y {
  /** Web: the trigger's role (`aria-haspopup` is `popupRole`). */
  readonly triggerRole: SelectorWebRole
  /** Web: the role of the popup body, also the trigger's `aria-haspopup`. */
  readonly popupRole: SelectorWebRole
  readonly optionRole: SelectorWebRole
  /** Web: `aria-multiselectable` on the list. */
  readonly multiselectable: boolean
  /** Native: `accessibilityRole` of a row. */
  readonly nativeRowRole: SelectorNativeRole
}

const TABLE: Readonly<Record<SelectorKind, SelectorA11y>> = {
  single: {
    triggerRole: 'combobox',
    popupRole: 'listbox',
    optionRole: 'option',
    multiselectable: false,
    nativeRowRole: 'radio',
  },
  multi: {
    triggerRole: 'combobox',
    popupRole: 'listbox',
    optionRole: 'option',
    multiselectable: true,
    nativeRowRole: 'checkbox',
  },
  menu: {
    triggerRole: 'button',
    popupRole: 'menu',
    optionRole: 'menuitem',
    multiselectable: false,
    nativeRowRole: 'menuitem',
  },
  date: {
    triggerRole: 'button',
    popupRole: 'grid',
    optionRole: 'gridcell',
    multiselectable: false,
    nativeRowRole: 'button',
  },
  datetime: {
    triggerRole: 'button',
    popupRole: 'grid',
    optionRole: 'gridcell',
    multiselectable: false,
    nativeRowRole: 'button',
  },
}

/** One table read by both renderers: ARIA on the web, accessibilityRole on native. */
export function selectorA11y(kind: SelectorKind): SelectorA11y {
  return TABLE[kind]
}
