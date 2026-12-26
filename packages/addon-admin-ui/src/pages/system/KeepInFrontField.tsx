/**
 * "Keep in front" (planning#1636): the one row every kind of notification rule shows. It writes
 * only what a person picks: a rule nobody touched keeps following the default of its kind.
 */
import { KEEP_IN_FRONT_MINUTES, type AppRuleSource, type KeepInFrontMin } from '@dominevo/types'
import { Select, useSystem } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { DIGEST_HINT_CLASS, DIGEST_LABEL_CLASS } from './notification-digest-fields'
import { APP_RULES_QUERY_KEY, currentLocale } from './source-rules.helpers'

export interface KeepInFrontFieldProps {
  /** What the rule says; `undefined` = nothing, so the default is shown. */
  readonly value: KeepInFrontMin | undefined
  readonly defaultMin: KeepInFrontMin
  readonly onChange: (minutes: KeepInFrontMin) => void
}

export function KeepInFrontField({ value, defaultMin, onChange }: KeepInFrontFieldProps) {
  const { t } = useTranslation()
  const label = t('notificationRules.keepInFront.label', 'Keep in front')
  return (
    <div>
      <label className={DIGEST_LABEL_CLASS}>{label}</label>
      <Select
        aria-label={label}
        value={String(value ?? defaultMin)}
        options={KEEP_IN_FRONT_MINUTES.map((minutes) => ({
          value: String(minutes),
          label:
            minutes === 0
              ? t('notificationRules.keepInFront.off', 'Off')
              : t('notificationRules.keepInFront.minutes', { count: minutes }),
        }))}
        onChange={(event) => {
          const picked = KEEP_IN_FRONT_MINUTES.find((min) => String(min) === event.target.value)
          if (picked !== undefined) onChange(picked)
        }}
        data-testid="keep-in-front"
      />
      <p className={DIGEST_HINT_CLASS}>
        {t(
          'notificationRules.keepInFront.hint',
          'For this time after it, other notifications reach the same phone without a sound. Alarms, dangers and urgent notifications still sound.',
        )}
      </p>
    </div>
  )
}

/** The hub says the default of every rule kind only when it stores the choice too. */
export function speaksKeepInFront(sources: readonly AppRuleSource[]): boolean {
  return sources.some((source) => source.kinds.some((kind) => kind.defaultDelivery !== undefined))
}

/**
 * Whether this hub keeps the choice of a rule that has its own editor. An older one drops it
 * without a word, so the row is not drawn until the hub has said that it knows it.
 */
export function useKeepInFrontSupported(): boolean {
  const system = useSystem()
  const locale = currentLocale()
  const query = useQuery({
    queryKey: [...APP_RULES_QUERY_KEY, 'sources', locale, null],
    queryFn: () => system.trpcClient.appRules.listSources.query({ locale }),
  })
  return speaksKeepInFront(query.data?.sources ?? [])
}
