import type { ServiceIsLeaf } from '@dominevo/types'
import { useTranslation } from 'react-i18next'
import { operatorLabel } from './recipe-parts'

/**
 * A condition on a service value, read and not edited here: the row says what
 * is compared, so a recipe that holds one is never shown as an empty row.
 */
export function ServiceIsLine({ leaf }: { readonly leaf: ServiceIsLeaf }) {
  const { t } = useTranslation()
  const { service, item, value } = leaf.ref
  const expected = Array.isArray(leaf.value) ? leaf.value.join(', ') : String(leaf.value)
  const unit = leaf.unit === undefined ? '' : ` ${leaf.unit}`
  return (
    <p className="text-xs text-foreground-subtle">
      {t('automation.serviceIs.line', {
        source: [service, item, value].filter(Boolean).join(' · '),
        operator: operatorLabel(leaf.operator),
        expected: `${expected}${unit}`,
      })}
    </p>
  )
}
