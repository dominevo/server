/**
 * "Only while a value of a service compares true" (`serviceValue`, planning#1662): rain is
 * expected, a calendar has an event now. It is the automation row's own editor over
 * `conditions.serviceValue`, with the one choice only a rule has: what it does while the value is
 * not known. The rule saves through the dialog's Save / Discard.
 *
 * The value is read as the rule's owner: a rule with no owner reads the house's items, and the
 * condition of a person's rule is that person's to change. Anybody who may edit the rule may
 * remove it.
 */
import type { NcServiceValueCondition } from '@dominevo/types'
import { NC_WHEN_UNKNOWN_DEFAULT, NcWhenUnknownSchema } from '@dominevo/types'
import { Button, Select, useSystem } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { PickerLabel } from '../build/automation/FieldPicker'
import { NO_SERVICE_VALUE } from '../build/automation/service-value-model'
import { ServiceValueFields } from '../build/automation/ServiceValueFields'

interface ServiceValueFieldProps {
  readonly value: NcServiceValueCondition | undefined
  /** The person the saved rule belongs to; absent for a rule of the house and for a new one. */
  readonly ownerUserId: string | undefined
  /** The rule also, or only, sends a summary on a schedule: that one does not read the value. */
  readonly scheduledSummary?: boolean
  readonly onChange: (next: NcServiceValueCondition | undefined) => void
}

type Ownership = 'house' | 'mine' | 'somebody-else' | 'asking' | 'not-read'

function useOwnership(ownerUserId: string | undefined): Ownership {
  const { trpcClient } = useSystem()
  const me = useQuery({
    queryKey: ['auth', 'me', 'id'],
    queryFn: async () => (await trpcClient.auth.me.query())?.id ?? null,
    enabled: ownerUserId !== undefined,
  })
  if (ownerUserId === undefined) return 'house'
  if (me.data === ownerUserId) return 'mine'
  if (me.isPending) return 'asking'
  return me.isError ? 'not-read' : 'somebody-else'
}

export function ServiceValueField({
  value,
  ownerUserId,
  scheduledSummary = false,
  onChange,
}: ServiceValueFieldProps) {
  const { t } = useTranslation()
  const ownership = useOwnership(ownerUserId)
  if (ownership === 'asking') {
    return <p className="text-xs text-foreground-subtle">{t('automation.serviceIs.loading')}</p>
  }
  const isEditable = ownership === 'house' || ownership === 'mine'
  const whenUnknown = value?.whenUnknown ?? NC_WHEN_UNKNOWN_DEFAULT
  return (
    <div className="space-y-2" data-testid="condition-service-value">
      {ownership === 'not-read' && (
        <p className="text-xs text-warning">{t('notificationRules.serviceValue.ownerNotRead')}</p>
      )}
      {ownership === 'somebody-else' && (
        <p className="text-xs text-foreground-subtle">
          {t(
            value === undefined
              ? 'notificationRules.serviceValue.ownerAdds'
              : 'notificationRules.serviceValue.ownerChanges',
          )}
        </p>
      )}
      {isEditable && (
        <ServiceValueFields
          draft={value ?? NO_SERVICE_VALUE}
          readsAs={ownership === 'mine' ? 'me' : 'house'}
          onChange={(next) => onChange({ ...next, whenUnknown })}
        />
      )}
      {value !== undefined && isEditable && (
        <div className="max-w-xs">
          <PickerLabel>{t('notificationRules.serviceValue.whenUnknown')}</PickerLabel>
          <Select
            aria-label={t('notificationRules.serviceValue.whenUnknown')}
            value={whenUnknown}
            options={NcWhenUnknownSchema.options.map((choice) => ({
              value: choice,
              label: t(`notificationRules.serviceValue.${choice}`),
            }))}
            onChange={(e) => {
              const picked = NcWhenUnknownSchema.safeParse(e.target.value)
              if (picked.success) onChange({ ...value, whenUnknown: picked.data })
            }}
          />
        </div>
      )}
      {value !== undefined && scheduledSummary && (
        <p className="text-xs text-foreground-subtle">
          {t('notificationRules.serviceValue.scheduledSummary')}
        </p>
      )}
      {value !== undefined && (
        <Button
          variant="ghost"
          size="sm"
          data-testid="nc-service-value-clear"
          onClick={() => onChange(undefined)}
        >
          {t('system.notificationDeviceReading.clear')}
        </Button>
      )}
    </div>
  )
}
