import { useSyncExternalStore } from 'react'
import { selectorPresentation } from '../selector/core/selector-presentation'
import type { SelectorPresentation } from '../selector/core/selector-types'

function subscribe(callback: () => void): () => void {
  window.addEventListener('resize', callback)
  return () => window.removeEventListener('resize', callback)
}

function getSnapshot(): SelectorPresentation {
  return selectorPresentation({ width: window.innerWidth, height: window.innerHeight })
}

function getServerSnapshot(): SelectorPresentation {
  return 'popover'
}

/**
 * How an overlay anchored to a control opens in THIS window: a bottom sheet
 * when compact (narrow, or a phone in landscape), a popover otherwise. The one
 * rule is `selectorPresentation` in the selector core; this only feeds it the
 * window size.
 */
export function useSelectorPresentation(): SelectorPresentation {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
