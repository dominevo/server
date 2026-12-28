/** What the page says when the hub did not save, in words. */
import type { AiModelRef } from '@dominevo/types'
import type { AiModel } from './model-facts'
import type { Translate } from './model-parts'
import type { PolicySave } from './use-ai-policy'

function namesOf(refs: readonly AiModelRef[], models: readonly AiModel[], t: Translate): string {
  const names = refs.map(
    (ref) =>
      models.find((model) => model.ref === ref)?.name ??
      t('aiModels.goneModel', 'a model that is gone'),
  )
  return names.join(', ')
}

function changedLine(t: Translate): string {
  return t(
    'aiModels.changedMeanwhile',
    'Not saved: someone changed these settings meanwhile. You now see them as they are: check, and save again.',
  )
}

/** `null` = it was saved. */
export function policySaveLine(
  outcome: PolicySave,
  models: readonly AiModel[],
  t: Translate,
): string | null {
  if (outcome.status === 'saved') return null
  if (outcome.status === 'failed') {
    return t('aiModels.notSaved', 'Not saved: the hub did not answer. Try again.')
  }
  if (outcome.status === 'changed') return changedLine(t)
  const names = namesOf(outcome.models, models, t)
  switch (outcome.reason) {
    case 'policy-changed':
      return changedLine(t)
    case 'destination-changed':
    case 'online-not-shown':
      return t(
        'aiModels.refusedAddress',
        'Not saved: {{names}} sends the text to another address now. Open Automatic, check it and save.',
        { names },
      )
    case 'ability-off':
      return t(
        'aiModels.refusedAbility',
        'Not saved: Chat is off for {{names}}. Switch it on, or take it out of Automatic.',
        { names },
      )
    case 'profile-missing':
      return t('aiModels.refusedMissing', 'Not saved: {{names}} is no longer there.', { names })
    case 'quota-not-declared':
      return t(
        'aiModels.refusedQuota',
        'Not saved: the account of {{names}} keeps to the free quota, and none is set in Providers.',
        { names },
      )
  }
}
