/**
 * Area field for Customize's identity block: the area tree as a path-labelled
 * list (`Home / Ground floor / Kitchen`) from `deviceManager.listAreas`, plus
 * Unassigned. The row only reports edits; the page's one Save persists them.
 * An empty value is Unassigned.
 */
import { useMemo } from 'react'
import { useDeviceManagerListAreas, Select } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { parentChoices } from '../../../../pages/areas/area-model'
import { InfoRow } from './overview-primitives'

export function AreaRow({
  label = 'Area',
  layout = 'inline',
  bound,
}: {
  readonly label?: string
  readonly layout?: 'inline' | 'stacked'
  readonly bound: {
    /** The area id, `''` = unassigned. */
    readonly value: string
    readonly onChange: (areaId: string) => void
  }
}) {
  const { t } = useTranslation()
  const { data } = useDeviceManagerListAreas()
  // An unanswered list is not an empty one: the current value stays selectable
  // (as Loading) and the control is disabled until `listAreas` answers.
  const pending = data === undefined
  const options = useMemo(
    () =>
      pending
        ? [{ value: bound.value, label: t('common.loading', 'Loading…') }]
        : [
            { value: '', label: t('shared.areaRow.unassigned', 'Unassigned') },
            ...parentChoices(data, null),
          ],
    [data, pending, bound.value, t],
  )

  return (
    <InfoRow
      label={label}
      layout={layout}
      value={
        <Select
          aria-label={label}
          value={bound.value}
          disabled={pending}
          options={options}
          onChange={(e) => bound.onChange(e.target.value)}
        />
      }
    />
  )
}
