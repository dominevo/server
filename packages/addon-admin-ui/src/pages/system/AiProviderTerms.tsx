/**
 * The terms of an online account, in the provider's dialog: whether its service uses what it is
 * sent, the quota it keeps to, and how the account stands now. A draft: the dialog saves it.
 */
import type { AccountQuotaState, ObservedQuota } from '@dominevo/types'
import {
  browserTimeZone,
  Button,
  formatLocaleDateTime,
  formatLocaleNumber,
  FormField,
  IconButton,
  Input,
  Select,
  Switch,
  TimezoneSelector,
} from '@dominevo/ui-library'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { ROW, ROWS, TAP, TAP_SQUARE } from './ai-models/model-parts'
import type { Translate } from './ai-models/model-parts'
import { limitOf, MAX_WINDOWS, newWindow } from './ai-provider-terms.helpers'
import type { TermsDraft, WindowDraft } from './ai-provider-terms.helpers'

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
const WHEN = { dateStyle: 'short', timeStyle: 'short' } as const

function countsLabel(counts: WindowDraft['counts'], t: Translate): string {
  return counts === 'requests' ? t('ai.countsRequests', 'requests') : t('aiModels.units', 'units')
}

interface SwitchRowProps {
  readonly title: string
  readonly hint: string
  readonly checked: boolean
  readonly onChange: (on: boolean) => void
}

function SwitchRow({ title, hint, checked, onChange }: SwitchRowProps): ReactElement {
  return (
    <label className={`${ROW} gap-3 px-3`}>
      <span className="min-w-0 flex-1 py-1 text-sm">
        {title}
        <span className="block text-xs text-foreground-muted">{hint}</span>
      </span>
      <Switch aria-label={title} checked={checked} onCheckedChange={onChange} />
    </label>
  )
}

interface LimitFieldsProps {
  readonly window: WindowDraft
  readonly onChange: (patch: Partial<WindowDraft>) => void
  readonly onRemove: () => void
}

function LimitFields({ window, onChange, onRemove }: LimitFieldsProps): ReactElement {
  const { t } = useTranslation()
  const limitLabel = t('ai.quotaLimit', 'At most')
  const countsTitle = t('ai.quotaCounts', 'Counts')
  const periodTitle = t('ai.quotaPeriod', 'In')
  const resetTitle = t('ai.quotaReset', 'Starts again')
  const hourTitle = t('ai.quotaHour', 'Hour')
  const scopeTitle = t('ai.quotaScope', 'Only for the model')
  return (
    <div className="flex items-start gap-2 border-b border-border p-3 last:border-b-0">
      <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-3">
        <FormField label={limitLabel}>
          <Input
            aria-label={limitLabel}
            inputMode="numeric"
            className="max-sm:h-10"
            value={window.limit}
            onChange={(e) => onChange({ limit: e.target.value })}
          />
        </FormField>
        <FormField label={countsTitle}>
          <Select
            aria-label={countsTitle}
            className="max-sm:h-10"
            value={window.counts}
            onChange={(e) =>
              onChange({ counts: e.target.value === 'tokens' ? 'tokens' : 'requests' })
            }
            options={(['requests', 'tokens'] as const).map((value) => ({
              value,
              label: countsLabel(value, t),
            }))}
          />
        </FormField>
        <FormField label={periodTitle}>
          <Select
            aria-label={periodTitle}
            className="max-sm:h-10"
            value={window.period}
            onChange={(e) => {
              const next = e.target.value
              onChange({ period: next === 'minute' || next === 'month' ? next : 'day' })
            }}
            options={[
              { value: 'minute', label: t('ai.perMinute', 'a minute') },
              { value: 'day', label: t('ai.perDay', 'a day') },
              { value: 'month', label: t('ai.perMonth', 'a month') },
            ]}
          />
        </FormField>
        {window.period !== 'minute' && (
          <FormField label={resetTitle}>
            <Select
              aria-label={resetTitle}
              className="max-sm:h-10"
              value={window.reset}
              onChange={(e) => onChange({ reset: e.target.value === 'fixed' ? 'fixed' : 'rolling' })}
              options={[
                { value: 'rolling', label: t('ai.resetRolling', 'A little at a time') },
                { value: 'fixed', label: t('ai.resetFixed', 'At a set hour') },
              ]}
            />
          </FormField>
        )}
        {window.period !== 'minute' && window.reset === 'fixed' && (
          <>
            <FormField label={hourTitle}>
              <Select
                aria-label={hourTitle}
                className="max-sm:h-10"
                value={String(window.hour)}
                onChange={(e) => onChange({ hour: Number(e.target.value) })}
                options={HOURS.map((hour) => ({
                  value: String(hour),
                  label: `${String(hour).padStart(2, '0')}:00`,
                }))}
              />
            </FormField>
            <FormField label={t('ai.quotaTimeZone', 'Time zone')}>
              <TimezoneSelector
                value={window.timeZone}
                onChange={(timeZone) => onChange({ timeZone })}
              />
            </FormField>
          </>
        )}
        <FormField label={scopeTitle}>
          <Input
            aria-label={scopeTitle}
            className="max-sm:h-10"
            maxLength={200}
            placeholder={t('ai.quotaScopeAll', 'All of the account')}
            value={window.scope}
            onChange={(e) => onChange({ scope: e.target.value })}
          />
        </FormField>
      </div>
      <IconButton
        variant="ghost"
        icon={X}
        className={TAP_SQUARE}
        aria-label={t('ai.quotaRemove', 'Remove this limit')}
        onClick={onRemove}
      />
    </div>
  )
}

function observedLine(seen: ObservedQuota, t: Translate): string {
  const counts = countsLabel(seen.counts, t)
  const figure =
    seen.remaining === null
      ? seen.limit === null
        ? t('ai.observedNothing', 'no figure')
        : t('ai.observedLimit', 'limit {{limit}} {{counts}}', {
            limit: formatLocaleNumber(seen.limit),
            counts,
          })
      : seen.limit === null
        ? t('ai.observedLeft', '{{left}} {{counts}} left', {
            left: formatLocaleNumber(seen.remaining),
            counts,
          })
        : t('ai.observedLeftOf', '{{left}} of {{limit}} {{counts}} left', {
            left: formatLocaleNumber(seen.remaining),
            limit: formatLocaleNumber(seen.limit),
            counts,
          })
  return `${seen.name}: ${figure} (${t('ai.observedAt', 'read {{when}}', {
    when: formatLocaleDateTime(seen.at, WHEN),
  })})`
}

export interface StoredTerms {
  readonly draft: TermsDraft
  /** `null` = the count could not be read: never "nothing used". */
  readonly state: AccountQuotaState | null
}

/** How the account stands, against the limits as they are SAVED. */
function Standing({ stored }: { readonly stored: StoredTerms }): ReactElement {
  const { t } = useTranslation()
  const { state, draft } = stored
  if (state === null) {
    return (
      <p className="text-xs text-warning">
        {t('ai.quotaUnread', 'How much of the account was used cannot be read now.')}
      </p>
    )
  }
  const windows = state.windows.flatMap(({ used, resetsAt }, index) => {
    const window = draft.windows[index]
    if (window === undefined) return []
    const counted = t('ai.quotaUsed', 'Used {{used}} of {{limit}} {{counts}}', {
      used: formatLocaleNumber(used),
      limit: formatLocaleNumber(limitOf(window.limit) ?? 0),
      counts: countsLabel(window.counts, t),
    })
    const again =
      resetsAt === null
        ? ''
        : `, ${t('ai.quotaAgain', 'some again {{when}}', {
            when: formatLocaleDateTime(resetsAt, WHEN),
          })}`
    return [`${counted}${again}`]
  })
  return (
    <div className="space-y-1 text-xs text-foreground-muted">
      {state.resting && (
        <p className="text-warning">
          {state.restingUntil === null
            ? t(
                'ai.accountRests',
                'The account rests: its quota is used up, and nobody said until when.',
              )
            : t('ai.accountRestsUntil', 'The account rests until {{when}}: its quota is used up.', {
                when: formatLocaleDateTime(state.restingUntil, WHEN),
              })}
        </p>
      )}
      {windows.map((line, index) => (
        <p key={draft.windows[index]?.key}>{line}</p>
      ))}
      {state.observed.length > 0 && (
        <>
          <p className="font-medium">{t('ai.observedTitle', 'What the service said last')}</p>
          {state.observed.map((seen) => (
            <p key={`${seen.name}:${seen.counts}`} className="break-words">
              {observedLine(seen, t)}
            </p>
          ))}
        </>
      )}
    </div>
  )
}

export interface AiProviderTermsProps {
  readonly draft: TermsDraft
  readonly onDraft: (draft: TermsDraft) => void
  /** Absent for a provider that is not saved yet. */
  readonly stored?: StoredTerms
}

export function AiProviderTerms({ draft, onDraft, stored }: AiProviderTermsProps): ReactElement {
  const { t } = useTranslation()
  const [nextKey, setNextKey] = useState(MAX_WINDOWS)
  return (
    <div className="space-y-2" data-testid="ai-provider-terms">
      <h4 className="text-xs font-medium text-foreground-muted">
        {t('ai.termsTitle', 'Online account')}
      </h4>
      <div className={ROWS}>
        <SwitchRow
          title={t('ai.usesData', 'It uses what it is sent')}
          hint={t(
            'ai.usesDataHint',
            'For example to improve its models. People see it, and are asked again when it changes.',
          )}
          checked={draft.usesYourData}
          onChange={(usesYourData) => onDraft({ ...draft, usesYourData })}
        />
        <SwitchRow
          title={t('aiModels.freeOnly', 'Free quota only')}
          hint={
            draft.freeOnly && draft.windows.length === 0
              ? t('ai.freeOnlyNoLimit', 'Add a limit: without one the account is never used')
              : draft.freeOnly
                ? t('ai.freeOnlyHint', 'It stops at the limits below, so it never becomes paid')
                : t(
                    'ai.freeOnlyOff',
                    'Off, its models can cost money, also the ones already in Automatic',
                  )
          }
          checked={draft.freeOnly}
          onChange={(freeOnly) => onDraft({ ...draft, freeOnly })}
        />
      </div>
      {draft.windows.length > 0 && (
        <div className={ROWS}>
          {draft.windows.map((window) => (
            <LimitFields
              key={window.key}
              window={window}
              onChange={(patch) =>
                onDraft({
                  ...draft,
                  windows: draft.windows.map((one) =>
                    one.key === window.key ? { ...one, ...patch } : one,
                  ),
                })
              }
              onRemove={() =>
                onDraft({ ...draft, windows: draft.windows.filter(({ key }) => key !== window.key) })
              }
            />
          ))}
        </div>
      )}
      <Button
        size="sm"
        variant="outline"
        className={TAP}
        disabled={draft.windows.length >= MAX_WINDOWS}
        onClick={() => {
          onDraft({ ...draft, windows: [...draft.windows, newWindow(nextKey, browserTimeZone())] })
          setNextKey(nextKey + 1)
        }}
      >
        <Plus className="h-3.5 w-3.5" />
        {t('ai.quotaAdd', 'Add a limit')}
      </Button>
      {stored !== undefined && <Standing stored={stored} />}
    </div>
  )
}
