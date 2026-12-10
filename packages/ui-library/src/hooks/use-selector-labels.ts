import { useMemo } from 'react'
import { useUiText } from '../contexts/ui-text'
import type { SelectorLabels } from '../selector/core/selector-types'

/** The selector's own strings, translated by the host's catalogue (`uiLibrary.selector.*`). */
export function useSelectorLabels(): SelectorLabels {
  const t = useUiText()
  return useMemo(
    () => ({
      all: t('uiLibrary.selector.all', 'All'),
      clear: t('uiLibrary.selector.clear', 'Clear'),
      done: t('uiLibrary.selector.done', 'Done'),
      searchPlaceholder: t('uiLibrary.selector.searchPlaceholder', 'Search…'),
      noMatches: t('uiLibrary.selector.noMatches', 'No matches'),
      loading: t('uiLibrary.selector.loading', 'Loading…'),
      failed: t('uiLibrary.selector.failed', 'Could not load'),
      retry: t('uiLibrary.selector.retry', 'Retry'),
    }),
    [t],
  )
}
