/**
 * The condition field of a link that starts from a two-state reading: one choice among what the
 * device reports, one entry per reading and direction ("When Front door opens"), in the words of
 * the capability vocabulary. Until the device's capabilities are known nothing is offered but the
 * stored choice: an unanswered device never looks like one with nothing to report (D315).
 */
import { SelectorInlineList } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { vocabLocale } from '../../../../pages/build/flow/command-vocab'
import { useDevicesBoundCaps } from '../../../device-do-action/use-device-bound-caps'
import {
  type StateOrigin,
  type StateOriginDevice,
  type StateOriginOption,
  stateOriginId,
  stateOriginOptions,
  stateOriginText,
} from './state-origin-model'

export interface StateFieldsProps {
  readonly deviceId: number
  readonly device: StateOriginDevice
  readonly value: StateOrigin | null
  readonly onChange: (origin: StateOrigin) => void
}

export function StateFields({ deviceId, device, value, onChange }: StateFieldsProps): ReactNode {
  const { t, i18n } = useTranslation()
  const locale = vocabLocale(i18n.language)
  const bound = useDevicesBoundCaps([deviceId])
  const offered = stateOriginOptions(bound.data?.get(deviceId) ?? [], device, locale)
  // A stored reading the device no longer reports stays visible: it is what the link does.
  const kept: readonly StateOriginOption[] =
    value === null || offered.some((o) => o.id === stateOriginId(value))
      ? []
      : [
          {
            id: stateOriginId(value),
            origin: value,
            text: stateOriginText(value, device, locale) ?? stateOriginId(value),
          },
        ]
  const options = [...offered, ...kept]
  return (
    <div className="flex flex-col gap-1" data-testid="trigger-state">
      <span className="text-xs text-foreground-muted">{t('customize.triggers.stateLabel')}</span>
      {bound.data === undefined && (
        <p
          role={bound.status === 'error' ? 'alert' : 'status'}
          className={`text-xs ${bound.status === 'error' ? 'text-warning' : 'text-foreground-subtle'}`}
        >
          {bound.status === 'error'
            ? t('customize.triggers.stateUnread')
            : t('customize.assign.checking')}
        </p>
      )}
      {(bound.data !== undefined || options.length > 0) && (
        <SelectorInlineList
          kind="single"
          label={t('customize.triggers.stateLabel')}
          options={options.map((o) => ({ value: o.id, label: o.text }))}
          value={value === null ? null : stateOriginId(value)}
          onPick={(id) => {
            const picked = options.find((o) => o.id === id)
            if (picked !== undefined) onChange(picked.origin)
          }}
          // The words that tell two entries apart come last: a long one wraps, never cut.
          renderOption={(o) => <span className="whitespace-normal">{o.label}</span>}
          emptyMessage={t('customize.triggers.stateNone')}
          labels={{ noMatches: t('customize.triggers.stateNone') }}
        />
      )}
    </div>
  )
}
