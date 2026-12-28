/** The question before anything is asked of a model that is, or may be, online: it counts on its account. */
import { useConfirm } from '@dominevo/ui-library'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { AiModel } from './model-facts'

export function useOnlineQuestion(): (model: AiModel | undefined) => Promise<boolean> {
  const { t } = useTranslation()
  const confirm = useConfirm()
  return useCallback(
    (model) =>
      confirm({
        title: t('aiModels.onlineTestTitle', 'Test an online model?'),
        message: t(
          'aiModels.onlineTestMessage',
          'The tests use sample text and photos only, never home data. They go to {{where}} and count on its account.',
          { where: model === undefined || model.where === '' ? (model?.name ?? '') : model.where },
        ),
        confirmLabel: t('aiModels.runTest', 'Test'),
        cancelLabel: t('common.cancel', 'Cancel'),
      }),
    [confirm, t],
  )
}
