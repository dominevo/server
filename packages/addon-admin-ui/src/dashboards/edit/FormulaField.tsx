/** A formula over the readings, and what each letter in it is. */
import { baseUnitOf, type ComputedInput, type DeviceSearchRequires } from '@dominevo/types'
import { ExpressionInput, useDeviceManagerSearch } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface FormulaFieldProps {
  readonly inputs: readonly ComputedInput[]
  readonly requires: DeviceSearchRequires
  readonly value: string
  readonly onChange: (value: string) => void
}

export function FormulaField({ inputs, requires, value, onChange }: FormulaFieldProps): ReactNode {
  const { t } = useTranslation()
  const ids = [...new Set(inputs.flatMap(({ deviceId }) => deviceId ?? []))]
  const { data } = useDeviceManagerSearch(
    { ids, requires, limit: Math.max(ids.length, 1) },
    { enabled: ids.length > 0 },
  )
  return (
    <div className="flex flex-col gap-2">
      <ExpressionInput
        label={t('dashboards.value.edit.formula')}
        value={value}
        bindings={inputs.map(({ name }) => name)}
        onChange={onChange}
      />
      <ul className="flex flex-col gap-0.5 text-xs text-foreground">
        {inputs.map(({ name, deviceId, cap, path }) => {
          const device = data?.items.find(({ id }) => id === deviceId)
          const reading = device?.values.find((one) => one.cap === cap && one.path === path)
          const unit = reading?.quantity && baseUnitOf(reading.quantity)
          return (
            <li key={name} className="flex items-baseline gap-2">
              <span className="font-mono font-semibold">{name}</span>
              <span className="min-w-0 truncate">
                {deviceId === null
                  ? t('dashboards.value.removed')
                  : [device?.name ?? `#${deviceId}`, reading?.label].filter(Boolean).join(' · ')}
              </span>
              {unit !== undefined && <span className="text-foreground-muted">{unit}</span>}
            </li>
          )
        })}
      </ul>
      <p className="text-xs text-foreground-muted">{t('dashboards.value.edit.formulaHelp')}</p>
    </div>
  )
}
