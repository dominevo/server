/**
 * The choice "stop telling me about this series". It writes one thing, the exception in the rule of
 * the person who tapped: the rule for everyone and the other people's rules are not touched, and the
 * exception is honoured for both. Writing it twice, or for a person with no rule, is the same write.
 */
import {
  type INotificationAnswersProvider,
  type IScopedLogger,
  isNotificationAnswersCaller,
} from '@dominevo/types'
import { TITLES_MAX } from './record-kinds.js'
import { personalRuleId, type ReadyRuleStore } from './rule-store.js'
import type { ReadyOccurrences } from './occurrences.js'
import { occurrenceOfKey } from './title-key.js'

export const STOP_SERIES_CHOICE_ID = 'stop-series'

export function createReadyAnswers(deps: {
  readonly store: Pick<ReadyRuleStore, 'change'>
  readonly occurrences: Pick<ReadyOccurrences, 'get'>
  readonly logger: IScopedLogger
}): INotificationAnswersProvider {
  return {
    deliver: async (input) => {
      if (!isNotificationAnswersCaller(input)) {
        throw new Error('notification-answers: only the notification centre delivers answers')
      }
      const ignored = (reason: string): { status: 'ignored'; reason: string } => {
        deps.logger.info('ready notifications: an answer was ignored', { meta: { reason } })
        return { status: 'ignored', reason }
      }
      if (input.kind !== 'choice' || input.choiceId !== STOP_SERIES_CHOICE_ID) {
        return ignored('unknown-choice')
      }
      const occurrenceId = occurrenceOfKey(input.occurrenceKey)
      const occurrence = occurrenceId === null ? null : await deps.occurrences.get(occurrenceId)
      if (occurrence?.kind !== 'series') return ignored('unknown-title')
      const { titleKey } = occurrence
      await deps.store.change(personalRuleId(input.userId), undefined, (rule) => ({
        name: rule.name,
        enabled: rule.enabled,
        config: rule.config.exceptTitles.includes(titleKey)
          ? rule.config
          : {
              ...rule.config,
              // Full: the oldest exception makes room, the tap is never lost.
              exceptTitles: [...rule.config.exceptTitles, titleKey].slice(-TITLES_MAX),
            },
      }))
      deps.logger.info('ready notifications: a person stopped a series', {
        meta: { userId: input.userId },
      })
      return { status: 'accepted' }
    },
  }
}
