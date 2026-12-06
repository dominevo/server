/**
 * The parent of ONE area. It never lists the area itself or any of its
 * descendants (`wouldCreateCycle` through `parentChoices`): the server refuses a
 * cycle too (`area-cycle`), but a picker that offers it is a picker that lies.
 */
import type { Area } from '@dominevo/types'
import { Select } from '@dominevo/ui-library'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { parentChoices } from './area-model'

export interface AreaParentPickerProps {
  readonly areas: readonly Area[]
  /** The area being edited; `null` when it is being created. */
  readonly areaId: string | null
  /** The chosen parent, `null` = top level. */
  readonly value: string | null
  readonly disabled?: boolean
  readonly onChange: (parentId: string | null) => void
}

const TOP_LEVEL = ''

export function AreaParentPicker({
  areas,
  areaId,
  value,
  disabled,
  onChange,
}: AreaParentPickerProps) {
  const { t } = useTranslation()
  const options = useMemo(
    () => [
      { value: TOP_LEVEL, label: t('areas.parent.topLevel', 'Top level (no parent)') },
      ...parentChoices(areas, areaId),
    ],
    [areas, areaId, t],
  )
  return (
    <Select
      aria-label={t('areas.parent.label', 'Inside')}
      value={value ?? TOP_LEVEL}
      options={options}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value === TOP_LEVEL ? null : e.target.value)}
    />
  )
}
