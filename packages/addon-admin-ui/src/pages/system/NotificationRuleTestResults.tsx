/** What the dry run of a rule answered: the records it matched, and its service value now. */
import type { NcRule, NcTestResult } from '@dominevo/types'
import { formatLocaleDateTime } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'
import { AlertCircle, CheckCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

type ServiceReading = NonNullable<NcTestResult['serviceValue']>

function readingText({ verdict, reason, whenUnknown }: ServiceReading, t: TFunction): string {
  if (verdict !== null) return t(`notificationRules.serviceValue.test.${String(verdict)}`)
  const then = whenUnknown === 'notify' ? 'unknownNotify' : 'unknownSkip'
  return [
    t(`automation.serviceIs.unknown.${reason ?? 'read-failed'}`),
    t(`notificationRules.serviceValue.test.${then}`),
  ].join(' ')
}

interface ServiceValueReadingProps {
  readonly reading: ServiceReading
  readonly isPersonal: boolean
}

/** One reading for the whole run: every record is judged on the value as it is now. */
function ServiceValueReading({ reading, isPersonal }: ServiceValueReadingProps) {
  const { t } = useTranslation()
  return (
    <div
      className="space-y-1 text-caption text-foreground-subtle"
      data-testid="rule-test-service-value"
    >
      <p>
        {t('notificationRules.labels.serviceValue')}. {readingText(reading, t)}
      </p>
      {isPersonal && <p>{t('notificationRules.serviceValue.test.asHouse')}</p>}
    </div>
  )
}

export interface NotificationRuleTestResultsProps {
  readonly delivery: NcRule['delivery']
  readonly results: readonly NcTestResult[]
  readonly targetNames: readonly string[]
  /** The rule belongs to a person: a test still reads its service value for the house. */
  readonly isPersonal: boolean
}

/** Renders the testRule dry-run: matched/failed rows + the empty / device-event notes. */
export function NotificationRuleTestResults({
  delivery,
  results,
  targetNames,
  isPersonal,
}: NotificationRuleTestResultsProps) {
  const { t } = useTranslation()
  if (delivery === 'device-event') {
    return (
      <p className="mt-2 text-caption text-foreground-subtle">
        {t(
          'system.notificationRules.deviceEventRulesCannotBe',
          'Device-event rules cannot be dry-run: the sensor-event store has no cross-device scan surface, so a test returns no candidate records. The rule still fires live on a matching doorbell press / sensor change.',
        )}
      </p>
    )
  }
  if (results.length === 0) {
    return (
      <p className="mt-2 text-caption text-foreground-subtle">
        {t(
          'system.notificationRules.noRecordsInTheLast',
          'No records in the last 60 minutes matched — nothing to evaluate.',
        )}
      </p>
    )
  }
  const firing = results.filter((r) => r.wouldFire).length
  return (
    <div className="mt-2 space-y-1.5">
      {results[0]?.serviceValue !== undefined && (
        <ServiceValueReading reading={results[0].serviceValue} isPersonal={isPersonal} />
      )}
      <div className="text-caption text-foreground-subtle">
        {t('system.notificationRules.wouldFire', { firing, count: results.length })}
      </div>
      <ul className="divide-y divide-border rounded-md border border-border">
        {results.slice(0, 50).map((r) => (
          <li
            key={r.recordId}
            className="flex flex-wrap items-center gap-2 px-2.5 py-1.5 text-caption"
          >
            {r.wouldFire ? (
              <CheckCircle className="h-3.5 w-3.5 shrink-0 text-success" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-foreground-subtle" />
            )}
            <span className="w-32 shrink-0 text-foreground-subtle">
              {formatLocaleDateTime(r.timestamp)}
            </span>
            <span className="w-14 shrink-0 text-foreground-subtle">#{r.deviceId}</span>
            <span className="min-w-0 flex-1 truncate text-foreground">
              {r.label ?? r.className ?? t('system.notificationRules.objectFallback')}
            </span>
            {r.wouldFire ? (
              <span className="shrink-0 truncate text-success">
                → {targetNames.join(', ') || t('system.notificationRules.targetsFallback')}
              </span>
            ) : (
              r.failedCondition && (
                <span className="shrink-0 text-foreground-subtle">failed: {r.failedCondition}</span>
              )
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
