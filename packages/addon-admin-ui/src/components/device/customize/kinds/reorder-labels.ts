import type { ReorderLabels } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'

/** The reorder handle's strings, in the operator's language (planning#1461). */
export function reorderLabelsOf(t: TFunction): ReorderLabels {
  return {
    handle: (name) => t('customize.reorder.handle', { name }),
    hint: t('customize.reorder.hint'),
    pickedUp: (name, position, total) => t('customize.reorder.pickedUp', { name, position, total }),
    moved: (name, position, total) => t('customize.reorder.moved', { name, position, total }),
    dropped: (name, position, total) => t('customize.reorder.dropped', { name, position, total }),
    cancelled: (name) => t('customize.reorder.cancelled', { name }),
  }
}
