/**
 * "Replaces these rules" — the link one rule holds to the rules it stands in
 * for. The winner lists the rules it covers, how long a covered match waits for
 * the winner, and how long the covered rule stays quiet after the winner fired.
 * The covered rule shows the reverse as a read-only "Replaced by" line that
 * opens the winner.
 */

import {
  NC_REPLACES_SILENCE_DEFAULT_SEC,
  NC_REPLACES_SILENCE_MAX_SEC,
  NC_REPLACES_WAIT_DEFAULT_SEC,
  NC_REPLACES_WAIT_MAX_SEC,
  NC_REPLACES_WAIT_MIN_SEC,
  type NcRule,
} from '@dominevo/types'
import { Button, DurationInput, OptionSelect } from '@dominevo/ui-library'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { NcRuleFormState } from './rule-form-state'

export interface NotificationRuleReplacesProps {
  readonly form: Pick<NcRuleFormState, 'replacesRuleIds' | 'replacesWaitSec' | 'replacesSilenceSec'>
  /** The rule being edited; absent on a new rule. */
  readonly ownId: string | undefined
  readonly rules: readonly NcRule[]
  readonly onChange: (patch: Partial<NcRuleFormState>) => void
  readonly onOpenRule: (rule: NcRule) => void
}

export function NotificationRuleReplaces({
  form,
  ownId,
  rules,
  onChange,
  onOpenRule,
}: NotificationRuleReplacesProps) {
  const { t } = useTranslation()
  const options = useMemo(
    () => rules.filter((r) => r.id !== ownId).map((r) => ({ value: r.id, label: r.name })),
    [rules, ownId],
  )
  const replacedBy = useMemo(
    () =>
      ownId === undefined ? [] : rules.filter((r) => r.replaces?.ruleIds.includes(ownId) === true),
    [rules, ownId],
  )
  if (options.length === 0 && replacedBy.length === 0) return null
  const picked = form.replacesRuleIds.length > 0
  return (
    <div className="space-y-2" data-testid="rule-replaces">
      {options.length > 0 && (
        <OptionSelect
          mode="multi"
          options={options}
          value={[...form.replacesRuleIds]}
          onChange={(next) => onChange({ replacesRuleIds: next })}
          searchable
          creatable={false}
          label={t('system.notificationRules.replacesRules', 'Replaces these rules')}
          description={t(
            'system.notificationRules.replacesRulesHelp',
            'Example: a person walks to the door and rings. Make the doorbell rule replace the person rule, and only the doorbell notification arrives. A replaced notification is dropped only when this rule really notified the same recipient about the same camera.',
          )}
          emptyMessage={t('system.notificationRules.noOtherRules', 'No other rules.')}
          placeholder={t('system.notificationRules.searchRules', 'Search rules…')}
          testId="rule-replaces"
          optionTestIdPrefix="rule-replaces-option"
          listboxId="rule-replaces-listbox"
        />
      )}
      {picked && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-caption font-medium text-foreground mb-1">
              {t('system.notificationRules.replacesWait', 'Wait for this rule (seconds)')}
            </label>
            <DurationInput
              aria-label={t(
                'system.notificationRules.replacesWait',
                'Wait for this rule (seconds)',
              )}
              value={form.replacesWaitSec ?? NC_REPLACES_WAIT_DEFAULT_SEC}
              min={NC_REPLACES_WAIT_MIN_SEC}
              max={NC_REPLACES_WAIT_MAX_SEC}
              testIdPrefix="rule-replaces-wait"
              onChange={(seconds) => onChange({ replacesWaitSec: seconds })}
            />
            <p className="text-caption text-foreground-subtle mt-1">
              {t(
                'system.notificationRules.replacesWaitHelp',
                'A replaced rule that matches waits this long for this rule to fire, then is sent.',
              )}
            </p>
          </div>
          <div>
            <label className="block text-caption font-medium text-foreground mb-1">
              {t('system.notificationRules.replacesSilence', 'Quiet after this rule (seconds)')}
            </label>
            <DurationInput
              aria-label={t(
                'system.notificationRules.replacesSilence',
                'Quiet after this rule (seconds)',
              )}
              value={form.replacesSilenceSec ?? NC_REPLACES_SILENCE_DEFAULT_SEC}
              min={0}
              max={NC_REPLACES_SILENCE_MAX_SEC}
              testIdPrefix="rule-replaces-silence"
              onChange={(seconds) => onChange({ replacesSilenceSec: seconds })}
            />
            <p className="text-caption text-foreground-subtle mt-1">
              {t(
                'system.notificationRules.replacesSilenceHelp',
                'After this rule fired, replaced rules stay unsent on that camera for this long.',
              )}
            </p>
          </div>
        </div>
      )}
      {replacedBy.length > 0 && (
        <p className="text-caption text-foreground-subtle" data-testid="rule-replaced-by">
          {t('system.notificationRules.replacedBy', 'Replaced by:')}{' '}
          {replacedBy.map((r, i) => (
            <span key={r.id}>
              {i > 0 ? ', ' : ''}
              <Button
                variant="ghost"
                size="sm"
                data-testid={`rule-replaced-by-${r.id}`}
                onClick={() => onOpenRule(r)}
              >
                {r.name}
              </Button>
            </span>
          ))}
        </p>
      )}
    </div>
  )
}
