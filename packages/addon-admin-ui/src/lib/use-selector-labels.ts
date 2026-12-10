import type { SelectorLabels } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'

/** The words of the shared selector, in the operator's language. */
export function useSelectorLabels(): SelectorLabels {
  const { t } = useTranslation()
  return {
    all: t('selector.all'),
    clear: t('selector.clear'),
    done: t('selector.done'),
    searchPlaceholder: t('selector.searchPlaceholder'),
    noMatches: t('selector.noMatches'),
    loading: t('selector.loading'),
    failed: t('selector.failed'),
    retry: t('selector.retry'),
  }
}
