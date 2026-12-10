import { useMemo } from 'react'
import { useUiText } from '../../contexts/ui-text'
import type { SelectorLabels } from '../core/selector-types'
import { DEFAULT_SELECTOR_LABELS } from './selector-labels'

/** The selector words in the admin's language; English without a host provider. */
export function useSelectorLabels(): SelectorLabels {
  const t = useUiText()
  return useMemo(
    () => ({
      all: t('uiLibrary.selector.all', DEFAULT_SELECTOR_LABELS.all),
      clear: t('uiLibrary.selector.clear', DEFAULT_SELECTOR_LABELS.clear),
      done: t('uiLibrary.selector.done', DEFAULT_SELECTOR_LABELS.done),
      searchPlaceholder: t('uiLibrary.selector.search', DEFAULT_SELECTOR_LABELS.searchPlaceholder),
      noMatches: t('uiLibrary.selector.noMatches', DEFAULT_SELECTOR_LABELS.noMatches),
      loading: t('uiLibrary.selector.loading', DEFAULT_SELECTOR_LABELS.loading),
      failed: t('uiLibrary.selector.failed', DEFAULT_SELECTOR_LABELS.failed),
      retry: t('uiLibrary.selector.retry', DEFAULT_SELECTOR_LABELS.retry),
      noOptions: t('uiLibrary.selector.noOptions', DEFAULT_SELECTOR_LABELS.noOptions),
    }),
    [t],
  )
}
