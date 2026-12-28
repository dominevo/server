/** One argument of a service value ("tomorrow", "in the next 3 hours"), as the service offers it. */
import type { ServiceArg, ServiceScalar } from '@dominevo/types'
import { Input, Select } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { DraftNumberInput } from '../flow/DraftNumberInput'
import { PickerLabel } from './FieldPicker'

export interface ServiceArgFieldProps {
  readonly arg: ServiceArg
  readonly value: ServiceScalar | undefined
  /** `undefined` = the argument is left out. */
  readonly onChange: (next: ServiceScalar | undefined) => void
}

const LEFT_OUT = '\u0000none'

function localTime(ms: ServiceScalar | undefined): string {
  if (typeof ms !== 'number') return ''
  const at = new Date(ms)
  if (Number.isNaN(at.getTime())) return ''
  return new Date(ms - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export function ServiceArgField({ arg, value, onChange }: ServiceArgFieldProps) {
  const { t } = useTranslation()
  const { offer, label } = arg
  const leftOut =
    arg.optional === true ? [{ value: LEFT_OUT, label: t('automation.serviceIs.argLeftOut') }] : []
  const control = (): React.ReactNode => {
    switch (offer.kind) {
      case 'enum': {
        const stored = value === undefined ? '' : String(value)
        const known = stored === '' || offer.values.some((choice) => choice.value === stored)
        return (
          <Select
            aria-label={label}
            value={stored === '' && leftOut.length > 0 ? LEFT_OUT : stored}
            placeholder={t('automation.serviceIs.choose')}
            options={[
              ...leftOut,
              ...offer.values.map((choice) => ({ value: choice.value, label: choice.label })),
              ...(known ? [] : [{ value: stored, label: stored }]),
            ]}
            onChange={(e) => onChange(e.target.value === LEFT_OUT ? undefined : e.target.value)}
          />
        )
      }
      case 'boolean':
        return (
          <Select
            aria-label={label}
            value={value === undefined ? (leftOut.length > 0 ? LEFT_OUT : '') : String(value)}
            placeholder={t('automation.serviceIs.choose')}
            options={[
              ...leftOut,
              { value: 'true', label: t('common.yes') },
              { value: 'false', label: t('common.no') },
            ]}
            onChange={(e) =>
              onChange(e.target.value === LEFT_OUT ? undefined : e.target.value === 'true')
            }
          />
        )
      case 'number':
        return (
          <span className="inline-flex items-center gap-1">
            <DraftNumberInput
              className="w-20"
              aria-label={label}
              value={typeof value === 'number' ? value : undefined}
              onValue={(next) => onChange(next ?? undefined)}
            />
            {offer.unit !== undefined && (
              <span className="text-xs text-foreground-subtle">{offer.unit}</span>
            )}
          </span>
        )
      case 'time':
        return (
          <Input
            type="datetime-local"
            aria-label={label}
            value={localTime(value)}
            onChange={(e) => {
              const at = new Date(e.target.value).getTime()
              onChange(Number.isNaN(at) ? undefined : at)
            }}
          />
        )
      case 'text':
        return (
          <Input
            aria-label={label}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
          />
        )
    }
  }
  return (
    <div className="min-w-[8rem]">
      <PickerLabel>{label}</PickerLabel>
      {control()}
    </div>
  )
}
