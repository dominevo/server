import type { SelectorPresentation, SelectorViewport } from './selector-types'

/** Compact below this width: the 768 breakpoint both clients already use. */
const COMPACT_WIDTH_BELOW = 768
/** Compact below this height: a phone in landscape is under 500 high. */
const COMPACT_HEIGHT_BELOW = 500

/**
 * The only place that decides how a selector opens. By window size, never by
 * kind of selector, page or OS: compact (narrow or short) is a bottom sheet,
 * everything else a popover anchored to the trigger.
 */
export function selectorPresentation(viewport: SelectorViewport): SelectorPresentation {
  return viewport.width < COMPACT_WIDTH_BELOW || viewport.height < COMPACT_HEIGHT_BELOW
    ? 'sheet'
    : 'popover'
}
