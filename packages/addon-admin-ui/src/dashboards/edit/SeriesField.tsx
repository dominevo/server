/** Which reading of its device a chart is of: a sensor may have several, and a lock has a battery. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { FormField, Select } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { NotReadLink } from '../widgets/TileLink'
import { useSeriesList } from '../data/use-series'
import { wordOf } from '../widgets/large/ReadingTile'
import { chartDeviceOf } from '../widgets/style/chart-device'
import { textSetting } from '../widgets/widget-props'

export interface SeriesFieldProps {
  readonly widget: DashboardWidget
  readonly tile?: DeviceTile | null
  readonly callerId: string
  readonly onChange: (key: string, value: string) => void
}

export function SeriesField({
  widget,
  tile = null,
  callerId,
  onChange,
}: SeriesFieldProps): ReactNode {
  const { t, i18n } = useTranslation()
  const list = useSeriesList(callerId, chartDeviceOf(widget, tile))
  const value = textSetting(widget, 'series') ?? ''
  const kept = (list.data ?? []).filter(({ scope }) => scope === '')
  // A stored reading stays in the list while it is read, and if the hub keeps it no more.
  const unknown = value !== '' && !kept.some(({ key }) => key === value)
  const label = t('dashboards.edit.settings.series')
  return (
    <FormField label={label}>
      <Select
        aria-label={label}
        value={value}
        onChange={(event) => onChange('series', event.target.value)}
        options={[
          { value: '', label: t('dashboards.edit.settings.mainSeries') },
          ...kept.map((one) => ({ value: one.key, label: wordOf(one, i18n.language) })),
          ...(unknown ? [{ value, label: value }] : []),
        ]}
      />
      {list.isError && (
        <p className="text-xs text-foreground-muted">
          <NotReadLink onPress={() => void list.refetch()} />
        </p>
      )}
    </FormField>
  )
}
