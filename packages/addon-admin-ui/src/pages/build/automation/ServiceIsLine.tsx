import { useTranslation } from 'react-i18next'
import { operatorLabel } from './recipe-parts'
import type { ServiceComparisonDraft } from './service-value-model'

/**
 * A comparison with a service value as it is stored, for when the service cannot say what its parts
 * are called: the row still tells what it compares, and nothing of it is lost.
 */
export function ServiceIsLine({ comparison }: { readonly comparison: ServiceComparisonDraft }) {
  const { t } = useTranslation()
  const { service, item, value } = comparison.ref
  const expected = Array.isArray(comparison.value)
    ? comparison.value.join(', ')
    : String(comparison.value)
  const unit = comparison.unit === undefined ? '' : ` ${comparison.unit}`
  return (
    <p className="text-xs text-foreground-subtle">
      {t('automation.serviceIs.line', {
        source: [service, item, value].filter(Boolean).join(' · '),
        operator: operatorLabel(comparison.operator),
        expected: `${expected}${unit}`,
      })}
    </p>
  )
}
