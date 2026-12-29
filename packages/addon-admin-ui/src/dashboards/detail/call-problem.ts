/** What to tell the person of a call a sheet made itself, when it failed. */
import type { TFunction } from 'i18next'
import { callFailureOf } from '../data/call-failure'
import { failureText } from '../widgets/use-tile-commands'

export const callProblem = (error: unknown, t: TFunction): string =>
  callFailureOf(error).code === 'no-access'
    ? t('dashboards.tile.refused.noAccess')
    : failureText(error, t)
