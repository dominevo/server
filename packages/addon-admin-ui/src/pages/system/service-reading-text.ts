import type { NcServiceGateReading } from '@dominevo/types'
import type { TFunction } from 'i18next'

/** What the `serviceValue` gate of a rule reads now, and what the rule does with it (planning#1662). */
export function serviceReadingText(
  { verdict, reason, whenUnknown }: NcServiceGateReading,
  t: TFunction,
): string {
  const label = t('notificationRules.labels.serviceValue')
  if (verdict !== null) {
    return `${label}. ${t(`notificationRules.serviceValue.test.${String(verdict)}`)}`
  }
  const then = whenUnknown === 'notify' ? 'unknownNotify' : 'unknownSkip'
  const why = t(`automation.serviceIs.unknown.${reason ?? 'read-failed'}`)
  return `${label}. ${why} ${t(`notificationRules.serviceValue.test.${then}`)}`
}
