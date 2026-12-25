/** The settings of one widget. They reach the draft together, with "Done". */
import type { DashboardPage, DashboardWidget } from '@dominevo/types/client'
import { DeviceValuePicker, FormField, Select, useDeviceSeriesList } from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WidgetOptions } from '../model/draft'
import type { GridSize } from '../model/layout'
import { coreWidgetOf } from '../widgets/registry'
import { textSetting } from '../widgets/widget-props'
import { LookFields } from './LookFields'
import { coreOfferOf } from './offers'
import { SettingsDialog } from './SettingsDialog'
import { lookDraftOf, withLook, withSetting } from './widget-options'

export interface WidgetContent {
  readonly config: DashboardWidget['config']
  readonly devices: readonly number[]
  readonly options: WidgetOptions
}

export interface WidgetChange extends WidgetContent {
  readonly size: GridSize
}

const sizeKey = ({ w, h }: GridSize): string => `${w}x${h}`

interface SeriesFieldProps {
  readonly deviceId: number
  readonly value: string
  readonly onChange: (key: string) => void
}

/** The readings of the device the hub keeps a history of. */
function SeriesField({ deviceId, value, onChange }: SeriesFieldProps): ReactNode {
  const { t } = useTranslation()
  const { list } = useDeviceSeriesList(deviceId)
  const kept = list.status === 'ok' ? list.data.filter(({ scope }) => scope === '') : []
  // A stored reading stays in the list while it is read, and if the hub keeps it no more.
  const unknown = value !== '' && !kept.some(({ key }) => key === value)
  return (
    <FormField label={t('dashboards.edit.settings.series')}>
      <Select
        aria-label={t('dashboards.edit.settings.series')}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        options={[
          { value: '', label: t('dashboards.edit.settings.mainSeries') },
          ...kept.map(({ key, displayName }) => ({ value: key, label: displayName })),
          ...(unknown ? [{ value, label: value }] : []),
        ]}
      />
    </FormField>
  )
}

export interface WidgetSettingsProps {
  readonly widget: DashboardWidget
  readonly name: string
  /** What it is called without a name of its own. */
  readonly ownName: string
  /** The other pages of the dashboard. */
  readonly pages: readonly DashboardPage[]
  readonly size: GridSize
  /** The columns of its section: a wider size does not fit. */
  readonly columns: number
  readonly isAdmin: boolean
  readonly onDone: (change: WidgetChange) => void
  readonly onClose: () => void
}

export function WidgetSettings(props: WidgetSettingsProps): ReactNode {
  const { widget, name, ownName, pages, size, columns, isAdmin, onDone, onClose } = props
  const { t } = useTranslation()
  const [look, setLook] = useState(() => lookDraftOf(widget))
  const [picked, setPicked] = useState(size)
  const [deviceId, setDeviceId] = useState(widget.devices[0])
  const [fit, setFit] = useState(textSetting(widget, 'fit') ?? 'cover')
  const [series, setSeries] = useState(textSetting(widget, 'series') ?? '')

  const core = coreWidgetOf(widget)
  const offered = (core?.sizes ?? []).filter(({ w }) => w <= columns)
  // The one it was dragged to is a size like the others.
  const sizes = offered.some((one) => sizeKey(one) === sizeKey(size)) ? offered : [size, ...offered]
  const offer = coreOfferOf(widget.widgetId)

  const pickDevice = (next: number): void => {
    if (next === deviceId) return
    setDeviceId(next)
    // A reading belongs to its device: the new one may not have it.
    setSeries('')
  }

  const submit = (): void => {
    const named = withSetting(widget.config, 'title', look.title.trim())
    const fitted =
      widget.widgetId === 'camera' ? withSetting(named, 'fit', fit === 'cover' ? '' : fit) : named
    const config =
      widget.widgetId === 'sensor-chart' ? withSetting(fitted, 'series', series) : fitted
    onDone({
      config,
      devices: deviceId === undefined ? [] : [deviceId, ...widget.devices.slice(1)],
      options: withLook(widget, look),
      size: picked,
    })
  }

  const hasIcon = core?.hasIcon === true
  const content = (
    <>
      <FormField label={t('dashboards.edit.settings.device')}>
        <DeviceValuePicker
          pick="device"
          clearable={false}
          value={deviceId === undefined ? null : { deviceId }}
          onChange={(next) => next !== null && pickDevice(next.deviceId)}
          {...(offer?.deviceTypes && { fixedTypes: offer.deviceTypes })}
        />
      </FormField>
      <FormField label={t('dashboards.edit.settings.size')}>
        <Select
          aria-label={t('dashboards.edit.settings.size')}
          value={sizeKey(picked)}
          onChange={(event) =>
            setPicked(sizes.find((one) => sizeKey(one) === event.target.value) ?? picked)
          }
          options={sizes.map((one) => ({
            value: sizeKey(one),
            label: t('dashboards.edit.settings.cells', { w: one.w, h: one.h }),
          }))}
        />
      </FormField>
      {widget.widgetId === 'camera' && (
        <FormField label={t('dashboards.edit.settings.fit')}>
          <Select
            aria-label={t('dashboards.edit.settings.fit')}
            value={fit}
            onChange={(event) => setFit(event.target.value)}
            options={[
              { value: 'cover', label: t('dashboards.edit.settings.cover') },
              { value: 'contain', label: t('dashboards.edit.settings.contain') },
            ]}
          />
        </FormField>
      )}
      {widget.widgetId === 'sensor-chart' && isAdmin && deviceId !== undefined && (
        <SeriesField deviceId={deviceId} value={series} onChange={setSeries} />
      )}
    </>
  )
  return (
    <SettingsDialog
      name={name}
      onDone={submit}
      onClose={onClose}
      tabs={{
        content,
        look: (
          <LookFields
            draft={look}
            onChange={setLook}
            name={ownName}
            pages={pages}
            can={{
              hideTitle: true,
              title: true,
              icon: hasIcon,
              accent: hasIcon,
              device: isAdmin && deviceId !== undefined,
            }}
          />
        ),
      }}
    />
  )
}
