import type { SelectorPresentation, SelectorViewport } from './selector-types'

/** Widest compact window: the 768 breakpoint both clients already use, minus one. */
export const COMPACT_MAX_WIDTH = 767
/** Tallest compact window: a phone in landscape is under 500 high. */
export const COMPACT_MAX_HEIGHT = 499

/**
 * The only place that decides how a selector opens. By window size, never by
 * kind of selector, page or OS: compact (narrow or short) is a bottom sheet,
 * everything else a popover anchored to the trigger.
 */
export function selectorPresentation(viewport: SelectorViewport): SelectorPresentation {
  return viewport.width <= COMPACT_MAX_WIDTH || viewport.height <= COMPACT_MAX_HEIGHT
    ? 'sheet'
    : 'popover'
}
