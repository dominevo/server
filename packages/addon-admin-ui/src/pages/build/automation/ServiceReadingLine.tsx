/** What the value reads now, or why nobody knows: the same answer the condition is judged on. */
import type { ServiceScalar, ServiceValueDescriptor, ServiceValueRef } from '@dominevo/types'
import { resolveSensorDisplay, useUnitPreferences } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { useServiceReading } from './service-catalog'

export interface ServiceReadingLineProps {
  readonly reference: ServiceValueRef
  readonly declared: ServiceValueDescriptor
}

function useReadingText(declared: ServiceValueDescriptor): (value: ServiceScalar) => string {
  const unitPreferences = useUnitPreferences()
  return (value) => {
    if (typeof value === 'boolean') {
      return (value ? declared.whenTrue : declared.whenFalse) ?? String(value)
    }
    if (typeof value === 'string') {
      return declared.enumValues?.find((choice) => choice.value === value)?.label ?? value
    }
    if (declared.quantity === null || declared.quantity === 'none') return String(value)
    const shown = resolveSensorDisplay({ quantity: declared.quantity, unitPreferences }).format(
      value,
    )
    return `${shown.text} ${shown.unit}`.trim()
  }
}

export function ServiceReadingLine({ reference, declared }: ServiceReadingLineProps) {
  const { t } = useTranslation()
  const answer = useServiceReading(reference, true)
  const textOf = useReadingText(declared)
  if (answer === undefined) return null
  const line =
    answer === null || answer.value === null
      ? t(`automation.serviceIs.unknown.${answer?.reason ?? 'read-failed'}`)
      : t('automation.serviceIs.now', {
          value: textOf(answer.value),
          interpolation: { escapeValue: false },
        })
  return (
    <p className="text-xs text-foreground-subtle" data-testid="service-value-now">
      {line}
    </p>
  )
}
